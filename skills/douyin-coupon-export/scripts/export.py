"""从已核对店铺的抖店 export-data.json 生成 Excel，不连接后台。"""
import argparse
import json
import re
from io import BytesIO
from pathlib import Path
from collections import Counter
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import xlsxwriter
from openpyxl import load_workbook

def identifier(value):
    return isinstance(value,(str,int)) and re.fullmatch('[0-9]{16,20}',str(value))

def money(fen):
    if fen in (None,''):
        return None
    if not re.fullmatch('[0-9]+',str(fen)):
        raise ValueError('门槛与面额须为整数分')
    return float(Decimal(str(fen))/100)

def prepare(doc,shop):
    if not shop.isascii() or not shop.isdigit() or str(doc.get('shop'))!=shop:
        raise ValueError('店铺 ID 与本次任务不符')
    coupons=doc['coupons']
    if not coupons:
        raise ValueError('没有优惠券记录，先核实店铺及筛选条件')
    stamp=datetime.fromisoformat(doc['snapshotAt'].replace('Z','+00:00'))
    if not stamp.tzinfo:
        raise ValueError('快照时间缺时区')
    stamp=stamp.astimezone(timezone(timedelta(hours=8))).strftime('%Y-%m-%d %H:%M:%S')
    grouped,detail,unique=[],[],{}
    unfinished=list(doc.get('issues') or [])
    if 'categories' in doc and Counter(c.get('category') for c in coupons)!=Counter(
        {k:int(v) for k,v in doc['categories'] if int(v)}):
        unfinished.append('各分类券数与列表不符')
    seen=set()
    sources={'scope':'范围分页','goods':'详情补回（goods）','type_detail':'详情补回（type_detail）'}
    for c in coupons:
        cid=str(c['id'])
        if not identifier(cid) or cid in seen or str(c.get('shop_id',shop))!=shop:
            raise ValueError('券 ID 异常、重复或店铺不符')
        seen.add(cid)
        fields=[c.get('name'),cid,c.get('status'),money(c.get('threshold')),money(c.get('credit')),c.get('times')]
        if c.get('scope')=='all' or '全店' in str(c.get('eligibility','')):
            grouped.append(fields+[None,None,None,None,'全店通用，无固定清单',shop,stamp,None,None])
            continue
        warnings=list(c.get('issues') or [])
        if c.get('scope')!='specified' and '指定商品' not in str(c.get('eligibility','')):
            warnings.append('需复核券适用范围')
        expected=c.get('scopeTotal')
        if type(expected) is not int or expected<0:
            expected=None
            warnings.append('后台范围数未核实')
        keys,products=set(),set()
        recovered,suspect=set(),set()
        for item in c.get('items',[]):
            if not isinstance(item,dict) or not identifier(item.get('product_id')):
                warnings.append('已跳过格式异常的商品 ID')
                continue
            pid=str(item['product_id'])
            kind=str(item.get('channel_type') or '0')
            channel=str(item.get('channel_id') or '0')
            if not re.fullmatch('[0-9]+',channel):
                warnings.append('渠道 ID 异常，需复核')
            key=(pid,kind,channel)
            if key in keys:
                continue
            keys.add(key)
            products.add(pid)
            unique[pid]=unique.get(pid,0)+1
            source=item.get('source')
            flag=''
            if source in ('goods','type_detail'):
                recovered.add(pid)
                if not str(item.get('name') or '').strip():
                    suspect.add(pid)
                    flag='疑似下架/失效，待核实'
            detail.append([pid, item.get('name')]+fields+[kind,channel,sources.get(source,'未记录'),flag])
        gap=None if expected is None else expected-len(keys)
        if gap:
            warnings.append('范围数与关联数不一致')
        state='；'.join(dict.fromkeys(warnings)) or '数量一致'
        if warnings:
            unfinished.append(cid+' '+state)
        grouped.append(fields+[expected,len(keys),len(products),gap,state,shop,stamp,len(recovered),len(suspect)])
    return grouped,detail,unique,unfinished

def sheet(wb,name,headers,widths,rows,textcols,note,formats):
    title,header,normal,ids= formats
    sh=wb.add_worksheet(name)
    sh.hide_gridlines(2)
    sh.freeze_panes(2,1)
    sh.merge_range(0,0,0,len(headers)-1,note,title)
    sh.set_row(0,34)
    sh.set_row(1,24)
    for col,(label,width) in enumerate(zip(headers,widths)):
        sh.set_column(col,col,width)
        sh.write_string(1,col,label,header)
    for row,values in enumerate(rows,2):
        for col,val in enumerate(values):
            if isinstance(val,str):
                sh.write_string(row,col,val,ids if col in textcols else normal)
            elif val is not None:
                sh.write(row,col,val,normal)
    if rows:
        sh.autofilter(1,0,len(rows)+1,len(headers)-1)

def export(doc,shop,destination):
    group,detail,unique,issues=prepare(doc,shop)
    if destination.suffix.lower()!='.xlsx':
        raise ValueError('请指定 .xlsx 文件')
    if issues and '部分结果' not in destination.stem:
        destination=destination.with_name(destination.stem+'_部分结果.xlsx')
    status='部分结果' if issues else '已核对'
    note=f'{status}  ·  {len(group)} 张券  /  {len(detail)} 条关联  /  {len(unique)} 个商品 ID'
    buf=BytesIO()
    with xlsxwriter.Workbook(buf,{'in_memory':True,'strings_to_formulas':False,'strings_to_urls':False}) as wb:
        common={'font_name':'Microsoft YaHei','font_size':10,'valign':'vcenter'}
        formats=[wb.add_format(dict(common,**x)) for x in [
            dict(bg_color='#873818' if issues else '#153546',font_color='white',bold=True,text_wrap=True),
            dict(bg_color='#176D73',font_color='white',bold=True),
            dict(font_color='#213749'),dict(num_format='@',font_color='#174665')]]
        fields=['券名','优惠券 ID','状态','门槛（元）','减额（元）','领取时间及有效期']
        widths=[29,25,13,14,14,68]
        sheet(wb,'去重商品ID',['商品 ID','关联数'],[32,19],list(unique.items()),{0},note,formats)
        sheet(wb,'券与商品明细',['商品 ID','商品名称']+fields+['渠道类型','渠道 ID','数据来源','商品核实提示'],
              [25,44]+widths+[14,25,30,32],detail,{0,3,8,9},note,formats)
        sheet(wb,'逐券核对',fields+['后台范围数','关联数','去重商品数','差额','核对结果','店铺 ID','采集时间（北京）','补回商品数','疑似下架/失效商品数'],
              widths+[14,12,14,10,52,18,26,16,26],group,{1,11},note,formats)
        if issues:
            sheet(wb,'待核实',['序号','原因'],[10,100],list(enumerate(issues,1)),set(),note,formats)
    buf.seek(0)
    book=load_workbook(buf,read_only=True)
    try:
        for tab,expected,positions in [('去重商品ID',list(unique.items()),[0]),('券与商品明细',detail,[0,3,8,9]),('逐券核对',group,[1,11])]:
            ws=book[tab]
            if ws.max_row!=len(expected)+2:
                raise ValueError(tab+' 行数不一致')
            for actual,wanted in zip(ws.iter_rows(min_row=3),expected,strict=True):
                if any(actual[i].value!=wanted[i] or actual[i].data_type!='s' for i in positions):
                    raise ValueError(tab+' ID 回读失败')
    finally:
        book.close()
    with destination.open('xb') as out:
        out.write(buf.getvalue())
    return dict(文件=str(destination),状态=status,券数=len(group),关联数=len(detail),
                去重商品数=len(unique),补回商品数=len({r[0] for r in detail if r[10].startswith('详情补回')}),
                疑似下架或失效商品数=len({r[0] for r in detail if r[11]}),待核实=issues)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot',type=Path)
    parser.add_argument('destination',type=Path)
    parser.add_argument('--shop',required=True,help='本次已核对的店铺 ID')
    args=parser.parse_args()
    doc=json.loads(args.snapshot.read_text(encoding='utf-8-sig'))
    print(json.dumps(export(doc,args.shop,args.destination),ensure_ascii=False))
