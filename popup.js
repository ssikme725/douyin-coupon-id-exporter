import { parseCouponResponse, buildXlsx, readSelectedCount } from './core.mjs';
import { collectCouponScope } from './scope-reader.mjs';
import { readCouponDetails } from './detail-reader.mjs';

const button = document.getElementById('export');
const status = document.getElementById('status');
const setStatus = (message, error = false) => {
  status.textContent = message;
  status.classList.toggle('error', error);
};

async function readCouponFromCurrentPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = new URL(tab?.url || 'about:blank');
  const couponId = url.searchParams.get('id');
  if (url.hostname !== 'fxg.jinritemai.com' || !url.pathname.includes('/marketing/coupon/detail') || !/^\d+$/.test(couponId || '')) {
    throw new Error('请先打开抖店的优惠券详情页。');
  }
  let injection;
  try {
    [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      args: [couponId],
      func: readCouponDetails
    });
  } catch (error) {
    injection = { result: { error: error?.message || '详情读取失败，已尝试分页读取。' } };
  }
  const result = injection?.result || { error: '未能读取详情数据，已尝试分页读取。' };
  if (result.fatal) throw new Error(result.error);
  return { couponId, tabId: tab.id, pageText: '', ...result };
}

button.addEventListener('click', async () => {
  button.disabled = true;
  setStatus('正在读取优惠券商品…');
  try {
    const { couponId, tabId, responseText, pageText, name, error: detailError } = await readCouponFromCurrentPage();
    let coupon = { id: couponId, name: name || '', ids: [], warnings: detailError ? [detailError] : [] };
    if (typeof responseText === 'string') {
      try {
        coupon = parseCouponResponse(responseText, couponId, { allowMissingProducts: true });
        coupon.name ||= name || '';
      } catch (error) {
        if (error?.code === 'COUPON_MISMATCH') throw error;
        coupon.warnings.push(error?.message || '详情无法解析，已尝试分页读取。');
      }
    }
    const total = readSelectedCount(pageText);
    let warnings = [...coupon.warnings];
    let complete = total !== null && coupon.ids.length === total && !warnings.length;
    if (!complete) {
      setStatus(`详情返回 ${coupon.ids.length} 个商品，正在分批读取完整列表，请保持弹窗打开…`);
      try {
        const [result] = await chrome.scripting.executeScript({
          target: { tabId },
          world: 'MAIN',
          args: [couponId, total, coupon.ids, true],
          func: collectCouponScope
        });
        const collected = result?.result;
        if (!collected) throw new Error('浏览器未返回商品分页结果。');
        if (collected.error) warnings.push(collected.error);
        if (Array.isArray(collected.warnings)) warnings.push(...collected.warnings);
        const captured = Array.isArray(collected.ids)
          ? collected.ids.filter(id => typeof id === 'string' && /^\d{16,20}$/.test(id)) : [];
        coupon.ids = [...new Set([...coupon.ids, ...captured])];
        complete = collected.complete === true && !warnings.length &&
          captured.length === new Set(captured).size && captured.length === collected.ids?.length &&
          coupon.ids.length <= collected.verifiedRecords &&
          collected.verifiedRecords === collected.total && (total === null || total === collected.total);
      } catch (error) {
        complete = false;
        warnings.push(error?.message || '分页读取中断，已保留详情中的商品 ID。');
      }
    }
    if (!coupon.ids.length) throw new Error(warnings.join('；') || '未抓到有效商品 ID，请刷新页面后重试。');
    const expectedText = total === null ? '未知' : String(total);
    const summary = complete ? `已核对完整，导出 ${coupon.ids.length} 个去重商品 ID`
      : `已导出 ${coupon.ids.length} 个去重商品 ID；页面显示 ${expectedText} 条，数量未完整核对`;
    coupon.exportSummary = `${summary}${warnings.length ? `；${[...new Set(warnings)].join('；')}` : ''}`;
    // Do not download a result after the tab navigated to another coupon/login page.
    const currentTab = await chrome.tabs.get(tabId);
    const currentUrl = new URL(currentTab.url || 'about:blank');
    if (currentUrl.hostname !== 'fxg.jinritemai.com' ||
        !currentUrl.pathname.includes('/marketing/coupon/detail') ||
        currentUrl.searchParams.get('id') !== couponId) {
      throw new Error('优惠券页面已切换，请在原优惠券页面重新导出。');
    }
    const bytes = buildXlsx(coupon);
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = `抖音优惠券_${couponId}_商品ID_${coupon.ids.length}个${complete ? '' : '_部分结果'}.xlsx`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 30000);
    setStatus(`${summary}。`);
  } catch (error) {
    setStatus(error?.message || '导出失败，请刷新优惠券页面后重试。', true);
  } finally {
    button.disabled = false;
  }
});
