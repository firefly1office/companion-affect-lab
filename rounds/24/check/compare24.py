# 两份打分结果逐个比：python compare24.py <rescore.json> <report.json>
import json,sys
a,b=(json.load(open(p,encoding='utf-8')) for p in sys.argv[1:3]); n=[0,0]; bad=[]
def go(x,y,p):
    if p=='/incomplete': return
    if isinstance(x,dict) and isinstance(y,dict):
        for k in sorted(set(x)|set(y)):
            if k not in x or k not in y: bad.append((p+'/'+k,'只有一边有','左' if k in x else '右'))
            else: go(x[k],y[k],p+'/'+k)
    elif isinstance(x,list) and isinstance(y,list):
        if len(x)!=len(y): bad.append((p,len(x),len(y)))
        for i,(u,v) in enumerate(zip(x,y)): go(u,v,f'{p}/{i}')
    elif isinstance(x,(int,float)) and isinstance(y,(int,float)) and not isinstance(x,bool) and not isinstance(y,bool):
        n[0]+=1
        if abs(x-y)>1e-7: bad.append((p,x,y))
    else:
        n[1]+=1
        if (x.replace(' ','')!=y.replace(' ','') if isinstance(x,str) and isinstance(y,str) else x!=y): bad.append((p,x,y))
go(a,b,''); print('数',n[0],'字',n[1],'对不上',len(bad)); [print(' ',*t) for t in bad[:40]]; sys.exit(bool(bad))
