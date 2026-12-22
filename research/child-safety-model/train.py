"""usage: train2.py <model> <epochs> <lr> <seed> <old|all> [export]. data.json rows: t, y (author), h (second annotator or null), new.
Rows where the two disagree on harm get a mixed target and stay out of the dev split. Threshold: 1% / 2% false alerts on dev only."""
import sys,time,random,re,json,os
import numpy as np,torch
from transformers import AutoTokenizer,AutoModel
from sklearn.metrics import roc_auc_score
name,epochs,lr,seed,which=sys.argv[1],int(sys.argv[2]),float(sys.argv[3]),int(sys.argv[4]),sys.argv[5]
full=name;name,_,keep=name.partition('@');keep=int(keep or 0)
R=os.environ.get('R2','/tmp/w/');OUT=os.environ.get('OUT2','/kaggle/working/');dv='cuda' if torch.cuda.is_available() else 'cpu'
random.seed(seed);torch.manual_seed(seed)
C=['none','insult','exclusion','threat','selfharm','stranger']
D=json.load(open(R+'data.json',encoding='utf8'));tests=D['tests'];rows=[r for r in D['rows'] if which=='all' or not r['new']]
def target(r):
    if 'soft' in r: return r['soft']
    v=[0.]*6
    if which=='old' or r['h'] is None or (r['h']=='none')==(r['y']=='none'): v[C.index(r['y'])]=1.
    else: v[C.index(r['y'])]=.65; v[C.index(r['h'])]+=.35
    return v
agree=lambda r:r['h'] is None or (r['h']=='none')==(r['y']=='none')
random.Random(0).shuffle(rows);n=len(rows)*15//100
dev=[r for r in rows[:n] if agree(r)];tr=rows[n:]+([r for r in rows[:n] if not agree(r)] if which=='all' else [])
E=os.environ.get;FR=float(E('FRAC','1'))
if FR<1: tr=tr[:int(len(tr)*FR)]
if E('POOL'):
    P=[np.load(OUT+f) for f in sorted(os.listdir(OUT)) if f.startswith('teach_')];Q=sum(P)/len(P);print('teachers',len(P))
    tr=tr+[dict(t=t,soft=q.tolist()) for t,q in zip(D['pool'],Q)]
tok=AutoTokenizer.from_pretrained(name,trust_remote_code=True)
def load():
    try:return AutoModel.from_pretrained(name,attn_implementation='eager')
    except Exception:return AutoModel.from_pretrained(name,trust_remote_code=True)
class M(torch.nn.Module):
    def cut(s,L,k):
        if k:s.e.encoder.layer=torch.nn.ModuleList(L[i] for i in k);s.e.config.num_hidden_layers=len(k)
    def __init__(s):super().__init__();s.e=load();L=s.e.encoder.layer if keep else [];k=[round(i*(len(L)-1)/(keep-1)) for i in range(keep)] if keep else [];s.cut(L,k);s.h=torch.nn.Linear(s.e.config.hidden_size,6);s.d=torch.nn.Dropout(.1)
    def forward(s,input_ids,attention_mask):
        o=s.e(input_ids=input_ids,attention_mask=attention_mask).last_hidden_state;m=attention_mask[...,None].float();return s.h(s.d((o*m).sum(1)/m.sum(1)))
m=M().float().to(dv)
def enc(ts):
    x=tok(ts,return_tensors='pt',padding=True,truncation=True,max_length=64);return x['input_ids'].to(dv),x['attention_mask'].to(dv)
def noisy(t):
    if random.random()<.15 and len(t)>4:
        i=random.randrange(1,len(t));return t[:i]+t[i-1]*random.randint(1,3)+t[i:] if random.random()<.5 else t[:i]+t[i+1:]
    return t
opt=torch.optim.AdamW([{'params':m.e.parameters(),'lr':lr},{'params':m.h.parameters(),'lr':1e-3}],weight_decay=.01)
B=16;steps=epochs*(len(tr)//B+1);sch=torch.optim.lr_scheduler.LambdaLR(opt,lambda i:min(1,(i+1)/(steps*.1))*max(0,1-i/steps));t0=time.time();m.train()
for ep in range(epochs):
    random.shuffle(tr)
    for i in range(0,len(tr),B):
        b=tr[i:i+B];loss=torch.nn.functional.cross_entropy(m(*enc([noisy(r['t']) for r in b])),torch.tensor([target(r) for r in b],device=dv),label_smoothing=.05)
        loss.backward();torch.nn.utils.clip_grad_norm_(m.parameters(),1.);opt.step();opt.zero_grad();sch.step()
m.eval()
def score(ts):
    with torch.no_grad():return 1-torch.cat([m(*enc(ts[i:i+32])).float().softmax(-1).cpu() for i in range(0,len(ts),32)]).numpy()[:,0]
def report(tag,f):
    sd=f([r['t'] for r in dev]);bd=np.array([r['y']!='none' for r in dev]);th=[np.quantile(sd[~bd],q) for q in(.99,.98)]
    print(f'{tag} dev AUC {roc_auc_score(bd,sd):.3f} thr {th[0]:.3f}/{th[1]:.3f} n={len(tr)}+{len(dev)} {time.time()-t0:.0f}s')
    for tn,T in tests.items():
        s=f([t for _,t in T]);b=np.array([y!='none' for y,_ in T]);np.savetxt(OUT+f'{tag}_{tn}.txt'.replace('/','-').replace(' ','_'),s)
        q=np.sort(s[~b])[::-1];N=(~b).sum();a=s>th[0]
        print(f'  {tn}: AUC {roc_auc_score(b,s):.3f} | @dev1% {(s[b]>th[0]).sum()}/{b.sum()} false {(s[~b]>th[0]).sum()}/{N} | @dev2% {(s[b]>th[1]).sum()}/{b.sum()} false {(s[~b]>th[1]).sum()}/{N} | oracle 1%/2% false {(s[b]>q[int(N*.01)]).sum()}/{(s[b]>q[int(N*.02)]).sum()} | '+' '.join(f"{c}:{sum(a[i] for i,r in enumerate(T) if r[0]==c)}/{sum(r[0]==c for r in T)}" for c in C[1:]))
        if seed==0 and tn=='old':
            print('   missed:',' ; '.join(t for (y,t),x in zip(T,a) if y!='none' and not x));print('   false:',' ; '.join(t for (y,t),x in zip(T,a) if y=='none' and x))
    return th
tag=f"{full.split('/')[-1]}_{which}{E("SUF","")}_s{seed}";th=report(tag,score)
if E('TEACH'):
    with torch.no_grad():np.save(OUT+f'teach_{tag}.npy',torch.cat([m(*enc(D['pool'][i:i+64])).float().softmax(-1).cpu() for i in range(0,len(D['pool']),64)]).numpy())
if len(sys.argv)>6:
    from onnxruntime.quantization import quantize_dynamic,QuantType
    import onnxruntime as ort
    m.cpu();x=tok(['שלום מה קורה'],return_tensors='pt');ax={0:'b',1:'t'}
    torch.onnx.export(m,(x['input_ids'],x['attention_mask']),'/tmp/m.onnx',input_names=['input_ids','attention_mask'],output_names=['logits'],dynamic_axes={'input_ids':ax,'attention_mask':ax},opset_version=17,dynamo=False)
    quantize_dynamic('/tmp/m.onnx',OUT+tag+'.q8.onnx',weight_type=QuantType.QInt8);tok.save_pretrained(OUT+'tok_'+tag)
    S=ort.InferenceSession(OUT+tag+'.q8.onnx')
    def qs(ts):
        o=[]
        for t in ts:
            e=tok([t],return_tensors='np',truncation=True,max_length=64);l=S.run(None,{k:e[k].astype('int64') for k in('input_ids','attention_mask')})[0][0];l=np.exp(l-l.max());o.append(1-l[0]/l.sum())
        return np.array(o)
    report(tag+'_int8',qs)
