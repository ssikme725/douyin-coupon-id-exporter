import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readCouponDetails } from './detail-reader.mjs';

const id = '9999999999999999999';
async function fixture({ status = 200, timeout = false, bodyFailure = false, navigate = false } = {}) {
  let timerCleared = false;
  const location = { href: `https://fxg.jinritemai.com/ffa/marketing/coupon/detail?id=${id}` };
  const context = {
    URL, location, AbortController,
    document: { body: { innerText: '已选数量 983 个' }, getElementById: () => ({ value: '虚构测试券' }) },
    setTimeout(callback, ms) {
      assert.equal(ms, 15000);
      if (timeout) queueMicrotask(callback);
      return 123;
    },
    clearTimeout(timer) { assert.equal(timer, 123); timerCleared = true; },
    fetch: async (url, options) => {
      assert.equal(url, `/marketing/coupons/v1/shopcoupons/${id}`);
      assert.equal(options.credentials, 'include');
      if (timeout) return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(new Error('AbortError'))));
      return { ok: status === 200, status, text: async () => {
        if (bodyFailure) throw new Error('响应传输中断');
        if (navigate) location.href = 'https://fxg.jinritemai.com/login/common';
        return 'test-response';
      } };
    }
  };
  const result = await vm.runInNewContext(`(${readCouponDetails.toString()})('${id}')`, context);
  assert.ok(timerCleared);
  return result;
}
assert.equal((await fixture()).responseText, 'test-response');
assert.match((await fixture({ status: 503 })).error, /503/);
assert.match((await fixture({ timeout: true })).error, /超时/);
assert.match((await fixture({ bodyFailure: true })).error, /传输中断/);
assert.equal((await fixture({ navigate: true })).fatal, true);
const fallback = await fixture({ status: 503 });
assert.equal(fallback.pageText, '已选数量 983 个');
assert.equal(fallback.name, '虚构测试券');
console.log('通过：详情正常读取、503、15秒超时、响应中断与页面切换；失败保留页面信息供分页回退。');
