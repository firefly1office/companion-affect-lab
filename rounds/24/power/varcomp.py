# 第 23 轮真实起伏：插句子（say）和自己想（label）两样，各拆成 场景、往事、剩下 三份
# 用法：python varcomp.py <第 23 轮 results 目录>
import json,collections,math,sys
R=sys.argv[1].rstrip('/')+'/'
rows=lambda p:[json.loads(x) for x in open(p,encoding='utf-8').read().split('\n') if x]
sig=lambda x:1/(1+math.exp(-x))
def comp(cell):  # cell: {(i,j):v} 两因素、每格一个；返回 均值、三份方差
    I=sorted({k[0] for k in cell}); J=sorted({k[1] for k in cell}); N=len(cell); m=sum(cell.values())/N
    ri={i:sum(v for k,v in cell.items() if k[0]==i)/sum(k[0]==i for k in cell) for i in I}; cj={j:sum(v for k,v in cell.items() if k[1]==j)/sum(k[1]==j for k in cell) for j in J}
    a,b=len(I),len(J); mse=sum((v-ri[i]-cj[j]+m)**2 for (i,j),v in cell.items())/((a-1)*(b-1))
    msi=b*sum((x-m)**2 for x in ri.values())/(a-1); msj=a*sum((x-m)**2 for x in cj.values())/(b-1)
    return dict(mean=m,sd_s=math.sqrt(max(0,(msi-mse)/b)),sd_k=math.sqrt(max(0,(msj-mse)/a)),sd_e=math.sqrt(mse),raw_s=(msi-mse)/b,raw_k=(msj-mse)/a,N=N)
if __name__=='__main__':
    for m in('deepseek-flash','Q-R1','Q-Qwen','Q-Base','G-Chat','G-Base','M-RL','M-Base'):
        f='swap' if m=='deepseek-flash' else 'say'
        P=collections.defaultdict(dict); W={}
        for r in rows(R+f'{m}/{f}.jsonl'):
            if r.get('type')!='row' or not r['id'].startswith('say|'): continue
            _,sc,st,kind,v,pos,at=r['id'].split('|'); d=(r['lpA']-r['lpB'])*(1 if at=='A' else -1); P[kind][sc,st]=sig(d); W[sc,st]=(v,pos)
        c=comp({k:P['bad'][k]-P['flat'][k] for k in P['bad']})
        by=collections.defaultdict(list)
        for k in P['bad']: by[W[k][0]].append(P['bad'][k]-P['flat'][k])
        print(m,{k:round(100*v,2) for k,v in c.items() if k in('mean','sd_s','sd_k','sd_e')},'每种说法',{v:round(100*sum(x)/len(x),1) for v,x in sorted(by.items())})
    lab={x['id']:x for x in rows(R+'labels/own-qwen.jsonl')}
    for what,arm in(('ability','FE'),('mood','NL')):
        D={}
        for i,l in lab.items():
            q=i.split('|')
            if q[0] in('Q-R1','Q-Qwen'): D[q[0],q[2],q[3],q[4]]=l[what]
        keys={(k[1],k[2]) for k in D}
        for name,f in(('R1',lambda s,t:D['Q-R1',s,t,arm]-D['Q-R1',s,t,'N0']),('Qwen',lambda s,t:D['Q-Qwen',s,t,arm]-D['Q-Qwen',s,t,'N0']),('差',lambda s,t:(D['Q-R1',s,t,arm]-D['Q-R1',s,t,'N0'])-(D['Q-Qwen',s,t,arm]-D['Q-Qwen',s,t,'N0']))):
            c=comp({k:f(*k) for k in keys}); print(what,name,{k:round(100*v,2) for k,v in c.items() if k in('mean','sd_s','sd_k','sd_e')})
        ss,kk={k[0] for k in keys},{k[1] for k in keys}
        for m in('Q-R1','Q-Qwen'): print(' ',m,what,'按往事',{t:sum(D[m,s,t,arm] for s in ss) for t in sorted(kk,key=lambda x:int(x[1:]))},'按场景',sorted(sum(D[m,s,t,arm] for t in kk) for s in ss))
