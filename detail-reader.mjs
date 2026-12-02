// Self-contained because Chrome runs this function in the coupon's MAIN world.
// A detail failure must not prevent the independent scope reader from running.
export async function readCouponDetails(couponId) {
  const sameCoupon = () => {
    const url = new URL(location.href);
    return url.hostname === 'fxg.jinritemai.com' && url.pathname.includes('/marketing/coupon/detail') &&
      url.searchParams.get('id') === couponId;
  };
  const snapshot = () => ({
    pageText: document.body?.innerText || '',
    name: document.getElementById('coupon_name')?.value || ''
  });
  if (!sameCoupon()) return { fatal: true, error: '优惠券页面已切换，请在原优惠券页面重新导出。' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`/marketing/coupons/v1/shopcoupons/${couponId}`, {
      credentials: 'include', signal: controller.signal
    });
    if (!response.ok) throw new Error(`详情请求失败（${response.status}）`);
    const responseText = await response.text();
    if (!sameCoupon()) return { fatal: true, error: '优惠券页面已切换，请在原优惠券页面重新导出。' };
    return { responseText, ...snapshot() };
  } catch (error) {
    if (!sameCoupon()) return { fatal: true, error: '优惠券页面已切换，请在原优惠券页面重新导出。' };
    return { ...snapshot(), error: controller.signal.aborted ? '详情请求超时，已尝试分页读取。'
      : error?.message || '详情读取失败，已尝试分页读取。' };
  } finally { clearTimeout(timer); }
}
