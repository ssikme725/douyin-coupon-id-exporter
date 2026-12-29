// 仅供已核对目标店铺、券 ID 与范围类型的 Ego 页面使用。不会自行选店、切页或发券。
const valid = x => typeof x === "string" && /^\d{16,20}$/.test(x);
const parse = s => JSON.parse(s.replace(/"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
  x => /^-?\d{16,}$/.test(x) ? '"'+x+'"' : x));
// 仅在商品范围配置中遍历，商品 ID 必须是完整的 product_id 字段。
function* detailProducts(root) {
  const stack=[root];
  while(stack.length){
    let item=stack.pop();
    if(typeof item==='string' && /^\s*[\[{]/.test(item)){
      try {item=parse(item);} catch {continue;}
    }
    if(!item || typeof item!=='object') continue;
    if(Object.hasOwn(item,'product_id')) yield item;
    const values=Object.entries(item);
    for(let i=values.length-1;i>=0;i--){
      if(!['name','product_name','description','remark'].includes(values[i][0]))
        stack.push(values[i][1]);
    }
  }
}
const key = x => JSON.stringify([x.product_id, String(x.channel_type ?? 0), String(x.channel_id ?? 0)]);
const base = '/marketing/coupons/v1/shopcoupons/';
export async function readCoupon(page, shop, target) {
  const {id, scope, selected=null} = target;
  if (!valid(id) || typeof shop!=='string' || !/^\d+$/.test(shop) || !['all','specified'].includes(scope))
    throw Error('请先核实店铺、券 ID 和范围类型');
  if(selected!==null && (!Number.isSafeInteger(selected)||selected<0)) throw Error('已选数量异常');
  async function get(path) {
    const url=new URL(await page.url());
    if(url.origin!=='https://fxg.jinritemai.com') throw Error('当前页面不是抖店');
    const r=await page.fetch(base+path,{method:'GET', timeout:16000});
    if(!r.ok) throw Error('HTTP '+r.status);
    const out=parse(r.body);
    if(out.code!==0 || !out.data) throw Error('未取得有效数据，核对登录和店铺');
    return out.data;
  }
  async function detail() {
    const d=await get(id);
    if(String(d.shop_id)!==shop || String(d.coupon_meta_id)!==id) throw Error('店铺或券 ID 变化，停止导出');
    return d;
  }
  const d=await detail();
  const issues=[];
  const coupon={id,shop_id:shop,scope,name:d.coupon_name||target.name,category:target.category,
    status:target.status,times:target.times,threshold:d.threshold,credit:d.credit,
    scopeTotal:selected,items:[],issues};
  if(scope==='all') return coupon;
  const records=new Map();
  function add(goods,source='scope',known=null) {
    for(const g of goods) {
      if(!valid(g?.product_id)) {issues.push('异常商品 ID');continue;}
      if(known?.has(g.product_id)) continue;
      const k=key(g);
      const name=[g.name,g.product_name].find(v=>typeof v==='string' && v.trim())?.trim() || '';
      const existing=records.get(k);
      if(existing){
        if(!existing.name && name) existing.name=name;
        continue;
      }
      records.set(k,{product_id:g.product_id,channel_id:String(g.channel_id??0),
        channel_type:g.channel_type??0,name,source});
    }
  }
  const size=20;
  const fetchRange=async n=>{
    const params=new URLSearchParams({page:String(n),size:String(size),coupon_meta_id:id,_bid:'ecom_market_shop',appid:'1'});
    const data=await get('get_coupon_scope?'+params);
    if(!Array.isArray(data.goods)||!Number.isSafeInteger(data.total)||data.total<0)throw Error('范围格式变化');
    return data;
  };
  let first;
  try {
    first=await fetchRange(1);
    const total=first.total;
    if(selected!==null && selected!==total) issues.push('页面与后台范围数不同');
    coupon.scopeTotal=total;
    add(first.goods);
    for(let n=2;n<=Math.ceil(total/size);n++){
      const next=await fetchRange(n);
      if(next.total!==total) {issues.push('采集期间范围数变化');break;}
      add(next.goods);
    }
    const again=await fetchRange(1);
    if(again.total!==total || JSON.stringify(again.goods.map(key))!==JSON.stringify(first.goods.map(key)))
      issues.push('采集期间首页变化');
  } catch {issues.push('分页读取或复核失败，请检查实际页面');}
  if(coupon.scopeTotal===null || records.size<coupon.scopeTotal){
    const known=new Set([...records.values()].map(x=>x.product_id));
    for(const field of ['goods','type_detail']){
      add(detailProducts(d[field]),field,known);
    }
  }
  const after=await detail();
  if(['threshold','credit','coupon_name'].some(k=>d[k]!==after[k])) issues.push('采集期间券信息变化');
  coupon.items=[...records.values()];
  if(coupon.scopeTotal!==records.size) issues.push('需复核关联数');
  coupon.issues=[...new Set(issues)];
  return coupon;
}
