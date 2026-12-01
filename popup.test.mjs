import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { parseCouponResponse, buildXlsx, readSelectedCount } from './core.mjs';
import { collectCouponScope } from './scope-reader.mjs';

const source = (await fs.readFile(new URL('./popup.js', import.meta.url), 'utf8')).replace(/^import .*;\r?\n/gm, '');
const couponId = '9999999999999999999';
const allIds = Array.from({ length: 1001 }, (_, i) => String(8000000000000000000n + BigInt(i)));
async function exportFixture({ apiCount = 500, total = 1001, collected = allIds,
  collectionError, switched = false, recovered = 0, serializedError, emptyResult = false } = {}) {
  let onClick, blob, downloadName, downloads = 0, requests = 0;
  const button = { addEventListener(_, callback) { onClick = callback; } };
  const status = { textContent: '', classList: { toggle() {} } };
  const url = `https://fxg.jinritemai.com/ffa/marketing/coupon/detail?id=${couponId}`;
  class TestURL extends URL {
    static createObjectURL(value) { blob = value; return 'blob:fixture'; }
  }
  const chrome = {
    tabs: {
      query: async () => [{ id: 1, url }],
      get: async () => ({ url: switched ? 'https://fxg.jinritemai.com/login/common' : url })
    },
    scripting: {
      executeScript: async ({ func, args }) => {
        requests++;
        if (requests === 1) return [{ result: {
          responseText: JSON.stringify({ code: 0, data: {
            coupon_meta_id: couponId, type_detail: JSON.stringify(allIds.slice(0, apiCount).map(product_id => ({ product_id })))
          } }),
          pageText: `已选数量 ${total} 个`
        } }];
        assert.equal(func, collectCouponScope);
        assert.equal(args[3], true);
        assert.equal(args[2].length, apiCount);
        if (collectionError) throw new Error(collectionError);
        if (serializedError) return [{ result: { error: serializedError } }];
        if (emptyResult) return [{ result: undefined }];
        return [{ result: { ids: collected, total, received: collected.length - recovered,
          recoveredFromDetail: recovered, verifiedRecords: collected.length,
          complete: collected.length === total, warnings: [] } }];
      }
    }
  };
  vm.runInNewContext(source, {
    parseCouponResponse, buildXlsx, collectCouponScope, readSelectedCount, chrome,
    URL: TestURL, Blob, setTimeout() {},
    document: {
      getElementById: id => id === 'export' ? button : status,
      body: { append() {} },
      createElement: () => ({ click() { downloads++; downloadName = this.download; }, remove() {} })
    }
  });
  await onClick();
  assert.equal(button.disabled, false);
  return { status: status.textContent, blob, downloadName, downloads, requests };
}
const partial = await exportFixture();
assert.equal(partial.requests, 2);
assert.equal(partial.downloads, 1);
assert.match(partial.status, /完整.*1001/);
const zipText = new TextDecoder().decode(await partial.blob.arrayBuffer());
assert.ok(zipText.includes(allIds.at(-1)));
const fast = await exportFixture({ apiCount: 1001 });
assert.equal(fast.requests, 1);
assert.equal(fast.downloads, 1);
const empty = await exportFixture({ apiCount: 0 });
assert.equal(empty.downloads, 1);
const recovered = await exportFixture({ recovered: 1 });
assert.equal(recovered.downloads, 1);
const serialized = await exportFixture({ serializedError: '分页第18页读取失败' });
assert.equal(serialized.downloads, 1);
assert.match(serialized.status, /500/);
const missingResult = await exportFixture({ emptyResult: true });
assert.equal(missingResult.downloads, 1);
assert.match(missingResult.downloadName, /部分结果/);
for (const args of [
  { collected: allIds.slice(0, 500) },
  { collected: [...allIds.slice(0, -1), allIds[0]] },
  { collectionError: '翻页超时' }
]) {
  const result = await exportFixture(args);
  assert.equal(result.downloads, 1);
  assert.match(result.downloadName, /部分结果/);
}
assert.equal((await exportFixture({ switched: true })).downloads, 0);
const screenshotCase = await exportFixture({ total: 983, collected: allIds.slice(0, 982) });
assert.equal(screenshotCase.downloads, 1);
assert.match(screenshotCase.downloadName, /982个_部分结果/);
assert.match(screenshotCase.status, /982.*983/);
const partialXml = new TextDecoder().decode(await screenshotCase.blob.arrayBuffer());
assert.match(partialXml, /页面显示 983 条/);
const writtenPartialIds = [...partialXml.matchAll(/<c r="B(\d+)" t="inlineStr"><is><t>(\d+)<\/t><\/is><\/c>/g)]
  .filter(match => Number(match[1]) >= 6).map(match => match[2]);
assert.deepEqual(writtenPartialIds, allIds.slice(0, 982));
const noIds = await exportFixture({ apiCount: 0, collected: [] });
assert.equal(noIds.downloads, 0);
console.log('通过：982/983条实际触发Excel下载并写入说明；请求失败导出已读500个；完整结果和零ID、页面身份保护。');
