// Self-contained: Chrome serializes this function into the coupon's MAIN world.
// Always retain valid IDs already read, even when later pages fail.
export async function collectCouponScope(couponId, expectedTotal, detailIds = [], returnErrors = false) {
  const size = 20;
  const validId = id => typeof id === 'string' && /^\d{16,20}$/.test(id);
  const detail = new Set(Array.isArray(detailIds) ? detailIds.filter(validId) : []);
  const ids = new Set(), rowKeys = new Set(), warnings = new Set();
  let total = null, received = 0, firstPageSignature, completed = false;
  const rowKey = item => JSON.stringify([item?.product_id, item?.channel_type ?? 0, String(item?.channel_id ?? 0)]);
  const assertPage = () => {
    const url = new URL(location.href);
    if (url.hostname !== 'fxg.jinritemai.com' ||
        !url.pathname.includes('/marketing/coupon/detail') || url.searchParams.get('id') !== couponId) {
      throw new Error('优惠券页面已切换或登录已失效，已保留此前读取的 ID。');
    }
  };
  const readPage = async page => {
    assertPage();
    const params = new URLSearchParams({ page: String(page), size: String(size), coupon_meta_id: couponId,
      _bid: 'ecom_market_shop', appid: '1' });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`/marketing/coupons/v1/shopcoupons/get_coupon_scope?${params}`, {
        credentials: 'include', signal: controller.signal
      });
      if (!response.ok) throw new Error(`商品分页请求失败（${response.status}）`);
      const text = await response.text();
      const payload = JSON.parse(text.replace(/"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
        token => /^-?\d{16,}$/.test(token) ? `"${token}"` : token));
      if (payload.code !== 0 || !Array.isArray(payload.data?.goods) ||
          !Number.isSafeInteger(payload.data.total) || payload.data.total < 1) {
        throw new Error('商品分页接口未返回有效列表，请确认已登录且优惠券包含指定商品。');
      }
      assertPage();
      return payload.data;
    } finally { clearTimeout(timer); }
  };
  try {
    for (let page = 1; ; page++) {
      const data = await readPage(page);
      if (total === null) total = data.total;
      if (data.total !== total || (expectedTotal !== null && total !== expectedTotal)) {
        warnings.add('商品总数与页面不一致或在导出期间变化。');
      }
      const expectedSize = Math.min(size, total - (page - 1) * size);
      if (data.goods.length > expectedSize) warnings.add(`第 ${page} 页条数超过预期。`);
      if (page === 1) firstPageSignature = JSON.stringify(data.goods.map(rowKey));
      let newRows = 0, validRows = 0;
      for (const item of data.goods) {
        if (!validId(item?.product_id)) { warnings.add('已跳过格式异常的商品 ID。'); continue; }
        validRows++;
        const key = rowKey(item);
        if (rowKeys.has(key)) { warnings.add('分页出现重复记录，已去重。'); continue; }
        rowKeys.add(key);
        ids.add(item.product_id);
        received++;
        newRows++;
      }
      if (validRows && !newRows) throw new Error(`第 ${page} 页没有新的有效记录，已停止重复读取。`);
      if (page >= Math.ceil(total / size)) {
        const first = await readPage(1);
        if (first.total !== total || JSON.stringify(first.goods.map(rowKey)) !== firstPageSignature) {
          warnings.add('商品列表在导出期间变化。');
        }
        completed = true;
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 80));
    }
  } catch (error) {
    warnings.add(error?.message || String(error || '商品分页读取失败。'));
  }
  const recoveredFromDetail = [...detail].filter(id => !ids.has(id)).length;
  // Preserve every valid ID from either source; never invent or pad missing IDs.
  detail.forEach(id => ids.add(id));
  const verifiedRecords = received + recoveredFromDetail;
  const targetTotal = expectedTotal ?? total;
  if (!ids.size) {
    const message = [...warnings].join('；') || '未抓到有效商品 ID，无法生成清单。';
    if (returnErrors) return { error: message, ids: [], total: targetTotal, complete: false, warnings: [...warnings] };
    throw new Error(message);
  }
  if (targetTotal !== null && verifiedRecords !== targetTotal) {
    warnings.add(`已读取 ${verifiedRecords}/${targetTotal} 条记录，商品 ID 已去重。`);
  }
  const complete = completed && warnings.size === 0 && targetTotal !== null && verifiedRecords === targetTotal;
  return { ids: [...ids], total: targetTotal, received, recoveredFromDetail, verifiedRecords,
    complete, warnings: [...warnings] };
}
