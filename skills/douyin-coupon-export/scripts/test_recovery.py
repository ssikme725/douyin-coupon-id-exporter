import json,subprocess,sys
from tempfile import TemporaryDirectory
from pathlib import Path
from openpyxl import load_workbook
from export import export

nested,partial,mixed=json.loads(subprocess.check_output(['node',Path(__file__).with_name('test-recovery.mjs')]))
with TemporaryDirectory() as folder:
    def check(c,name,counts):
        doc=dict(shop='1',snapshotAt='2026-01-01T00:00:00+08:00',coupons=[c])
        result=export(doc,'1',Path(folder)/(name+'.xlsx'))
        assert (result['补回商品数'],result['疑似下架或失效商品数'])==counts
        wb=load_workbook(result['文件'],read_only=True)
        try:
            detail=list(wb['券与商品明细'].iter_rows(min_row=3,values_only=True))
            assert tuple(wb['逐券核对']['N3:O3'][0][i].value for i in range(2))==counts
            assert len([r for r in detail if r[11]=='疑似下架/失效，待核实'])==counts[1]
            print(name,Path(result['文件']).name,len(detail),counts)
            return detail,result
        finally:
            wb.close()
    rows,result=check(nested,'nested',(9,9))
    assert result['状态']=='已核对' and result['去重商品数']==249
    assert all(r[10]=='范围分页' and not r[11] for r in rows[:240])
    assert all(r[10]=='详情补回（type_detail）' and r[11] for r in rows[240:])
    rows,result=check(partial,'partial',(0,0))
    assert len(rows)==982 and '部分结果' in result['文件']
    rows,result=check(mixed,'channels',(2,1))
    assert rows[2][10]=='详情补回（goods）' and not rows[2][11]
    assert result['去重商品数']==3
    for item in nested['items']:
        item.pop('source')
    rows,_=check(nested,'legacy',(0,0))
    assert all(r[10]=='未记录' and not r[11] for r in rows)
