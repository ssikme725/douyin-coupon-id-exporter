import assert from 'node:assert/strict';
import {readCoupon} from './read-coupon.mjs';
const id='9000000000000000001';
const rows=Array.from({length:983},(_,i)=>({product_id:String(8000000000000000000n+BigInt(i))}));
async function mock(total,goods,type_detail,extra=[]){
  const page={url:()=> 'https://fxg.jinritemai.com/',fetch:path=>{
    const n=Number(new URL(path,'https://fxg.jinritemai.com').searchParams.get('page'));
    const data=n?{total,goods:goods.slice((n-1)*20,n*20)}:
      {shop_id:'1',coupon_meta_id:id,type_detail,goods:extra};
    return {ok:true,body:JSON.stringify({code:0,data})};
  }};
  return readCoupon(page,'1',{id,scope:'specified',selected:total});
}
const nested=await mock(249,rows.slice(0,240),JSON.stringify({range:[{goods:JSON.stringify(rows.slice(0,249))}]}));
assert.deepEqual(nested.items.map(x=>x.product_id),rows.slice(0,249).map(x=>x.product_id));
assert.equal(nested.items.filter(x=>x.source==='type_detail').length,9);
assert.deepEqual(nested.issues,[]);
const partial=await mock(983,rows.slice(0,982),[]);
assert.equal(partial.items.length,982);
assert.ok(partial.issues.length);
const mixed=await mock(4,[rows[0],{...rows[0],channel_id:'1'}],
  {range:[null,rows[0],rows[1],{...rows[1],product_name:'test'}, {product_id:'123x'},rows[2]],description:JSON.stringify(rows[3])},[rows[1]]);
assert.equal(mixed.items.length,4);
assert.equal(mixed.items[2].name,'test');
assert.equal(mixed.items[2].source,'goods');
assert.ok(mixed.issues.length);
const flat=await mock(249,rows.slice(0,240),rows.slice(0,249));
assert.deepEqual(flat.items,nested.items);
console.log(JSON.stringify([nested,partial,mixed]));
