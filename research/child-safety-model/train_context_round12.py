"""Train a classifier that judges the LAST message given the conversation before it.
usage: train_ctx.py <model> <epochs> <lr> <seed> <context messages> [export]
env: FOLD=0|1 trains a teacher on half the data and labels the other half; SOFT=1 learns from those teachers. R2 = folder with data.json {rows, tests, conv, conv_test}; OUT2 = output folder; CONV=0 trains on single messages only."""
import sys,os,json,random,time,numpy as np,torch
from collections import Counter,defaultdict
from sklearn.metrics import roc_auc_score
from transformers import AutoModel,AutoTokenizer
name,epochs,lr,seed,K=sys.argv[1],int(sys.argv[2]),float(sys.argv[3]),int(sys.argv[4]),int(sys.argv[5])
R2=os.environ['R2'];OUT=os.environ['OUT2'];CONV=os.environ.get('CONV','1')=='1';MAX=512
random.seed(seed);np.random.seed(seed);torch.manual_seed(seed);dv='cuda' if torch.cuda.is_available() else 'cpu'
D=json.load(open(R2+'data.json',encoding='utf8'));C=['none','insult','exclusion','threat','selfharm','stranger'];ix={c:i for i,c in enumerate(C)}
ROLE={'child':'ילד','adult':'מבוגר','unknown':'לא מוכר'}
def items(convs):
    out=[]
    for c in convs:
        said=[]
        for m in c['msgs']:
            who=f"{m['s']} {ROLE[c['people'][m['s']]]}: "
            out.append(dict(ctx=said[-K:] if K else [],who=who,t=m['t'],y=m.get('y','none'),id=c['id'],pair=c.get('pair')))
            said=said+[(who,m['t'])]
    return out
def soft(r):
    if 'q' in r and 'y' not in r:return r['q']
    v=[0.]*6;v[ix[r['y']]]=1.;h=r.get('h')
    if 'q' in r:return [.5*a+.5*b for a,b in zip(v,r['q'])]
    if h and h in ix and (h=='none')!=(r['y']=='none'):v=[.65*x for x in v];v[ix[h]]+=.35
    return v
agree=lambda r:not r.get('h') or r['h'] not in ix or (r['h']=='none')==(r['y']=='none')
E=os.environ.get;FOLD=E('FOLD');half=lambda key:__import__('zlib').crc32(key.encode())%2
S=[dict(ctx=[],who='',t=r['t'],y=r['y'],h=r.get('h')) for r in D['rows']];random.Random(0).shuffle(S);n=len(S)*15//100
sdev=[r for r in S[:n] if agree(r)];tr=S[n:]+[r for r in S[:n] if not agree(r)]
g=sorted({c.get('pair') and c['id'][0]+c['pair'] or c['id'] for c in D['conv']});random.Random(0).shuffle(g);dv_g=set(g[:len(g)*15//100])
gid=lambda c:c.get('pair') and c['id'][0]+c['pair'] or c['id']
cdev=items([c for c in D['conv'] if gid(c) in dv_g]);ctr=items([c for c in D['conv'] if gid(c) not in dv_g])
alltr,allctr=tr,ctr;pool=[dict(ctx=[],who='',t=t) for t in D.get('pool',[])];gkey=lambda r:r['id'][0]+r['pair'] if r.get('pair') else r['id']
if FOLD:
    k=int(FOLD);tr=[r for r in tr if half(r['t'])!=k];ctr=[r for r in ctr if half(gkey(r))!=k]
if E('SOFT'):
    F=[np.load(OUT+f'teach_{k}.npz') for k in(0,1)];assert all(len(f['tr'])==len(tr) and len(f['ctr'])==len(ctr) for f in F)
    for rs,n in((tr,'tr'),(ctr,'ctr')):
        for i,r in enumerate(rs):r['q']=F[half(r['t'] if n=='tr' else gkey(r))][n][i].tolist()
    for i,r in enumerate(pool):r['q']=((F[0]['pool'][i]+F[1]['pool'][i])/2).tolist()
# No training conversation opens with a harmful message, so a model can learn "early = harmless". EMBED=1 therefore puts single messages,
# harmful and harmless alike, inside chats: with a sender, after 0 to 14 messages of an unrelated harmless conversation.
def openings(convs):return [[(r['who'],r['t']) for r in items([c])] for c in convs if all(m.get('y','none')=='none' for m in c['msgs'])]
def embed(r,rng,starts,k=None):
    said=rng.choice(starts);k=rng.choice((0,0,0,1,2,3,4,6,8,11,14)) if k is None else k;who=rng.choice(said)[0] if rng.random()<.8 else 'G ילד: '
    return dict(r,who=who,ctx=said[:k][-K:])
OPEN=openings([c for c in D['conv'] if gid(c) not in dv_g]);DOPEN=openings([c for c in D['conv'] if gid(c) in dv_g]);TOPEN=openings(D['conv_test'])
rg=random.Random(1);sdin=[embed(r,rg,DOPEN) for r in sdev]
tok=AutoTokenizer.from_pretrained(name,trust_remote_code=True)
try:base=AutoModel.from_pretrained(name,attn_implementation='eager')
except Exception:base=AutoModel.from_pretrained(name,trust_remote_code=True)
def fix_positions(b):
    """Newer transformers versions leave neodictabert's position tables (not stored in the checkpoint) uninitialised."""
    if hasattr(b,'freqs_cos'):
        h=b.config.hidden_size//b.config.num_attention_heads//2;f=1./(10000.**(torch.arange(h).float()/h));a=torch.outer(torch.arange(b.config.max_length).float(),f)
        d=max(float((b.freqs_cos.cpu().float()-a.cos()).abs().nan_to_num(9.,9.,9.).max()),float((b.freqs_sin.cpu().float()-a.sin()).abs().nan_to_num(9.,9.,9.).max()));print('position tables were','fine' if d<1e-2 else 'BROKEN, rebuilt')
        b.freqs_cos=a.cos().to(b.freqs_cos.device);b.freqs_sin=a.sin().to(b.freqs_sin.device)
    return b
base=fix_positions(base)
class M(torch.nn.Module):
    def __init__(s):super().__init__();s.e=base;s.h=torch.nn.Linear(base.config.hidden_size,6);s.d=torch.nn.Dropout(.1)
    def forward(s,input_ids,attention_mask,target_mask):
        o=s.e(input_ids=input_ids,attention_mask=attention_mask).last_hidden_state;w=target_mask[...,None].float();return s.h(s.d((o*w).sum(1)/w.sum(1)))
m=M().float().to(dv);cls,sep,pad=tok.cls_token_id,tok.sep_token_id,tok.pad_token_id or 0;cache={}
def ids(t):
    if t not in cache:cache[t]=tok(t,add_special_tokens=False)['input_ids']
    return cache[t]
SW={'א':'עה','ע':'א','ה':'א','ח':'כ','כ':'חק','ק':'כ','ט':'ת','ת':'ט','ס':'ש','ש':'ס','ו':'ב','ב':'ו'}
def noisy(t):                                           # spelling as children write; the same for harmless and harmful
    if len(t)<5 or random.random()>=.4:return t
    for _ in range(random.choice((1,1,2))):
        i=random.randrange(1,len(t));k=random.random();h='א'<=t[i]<='ת'
        if k<.3 and h:t=t[:i]+random.choice('יו')+t[i:]                      # extra vowel letter
        elif k<.5 and t[i] in 'יו':t=t[:i]+t[i+1:]                           # missing one
        elif k<.75 and t[i] in SW:t=t[:i]+random.choice(SW[t[i]])+t[i+1:]    # sound-alike
        elif k<.85:t=t[:i]+t[i-1]*random.randint(1,3)+t[i:]
        elif len(t)>5:t=t[:i]+t[i+1:]
    return t
def one(r,aug=False):
    x=ids(r['who'])+(tok(noisy(r['t']),add_special_tokens=False)['input_ids'] if aug else ids(r['t']));x=x[:96]+x[-32:] if len(x)>128 else x
    room=MAX-len(x)-3;past=[]
    for who,t in reversed(r['ctx']):                    # newest first, until the token budget is spent
        y=ids(who)+(tok(noisy(t),add_special_tokens=False)['input_ids'] if aug else ids(t));y=y[:32]+y[-16:] if len(y)>48 else y
        if len(y)+1>room:break
        past=y+[sep]+past;room-=len(y)+1
    a=[cls]+past;return a+x+[sep],[int(not past)]+[0]*(len(a)-1)+[1]*len(x)+[int(not past)]
def enc(rs,aug=False):
    z=[one(r,aug) for r in rs];L=max(len(a) for a,_ in z)
    f=lambda k,p:torch.tensor([q[k]+[p]*(L-len(q[k])) for q in z],device=dv)
    return f(0,pad),torch.tensor([[1]*len(a)+[0]*(L-len(a)) for a,_ in z],device=dv),f(1,0)
def epoch_rows():
    if not CONV:return list(tr)
    tr_=[embed(r,random,OPEN) if random.random()<.65 else r for r in tr] if E('EMBED') else tr
    bad=[r for r in ctr if r['y']!='none'];ok=[r for r in ctr if r['y']=='none']
    return tr_+(random.sample(pool,min(len(pool),3500)) if E('SOFT') else [])+bad*2+random.sample(ok,min(len(ok),int(os.environ.get('OKN','6000'))))+(lambda f:random.sample(f,min(len(f),2500)))([r for r in ok if r['id'][0] in 'tuvxB'])
def pred(rs):
    m.eval();out=np.zeros((len(rs),6));order=sorted(range(len(rs)),key=lambda i:len(rs[i]['ctx'])*20+len(rs[i]['t']))
    with torch.no_grad():
        for i in range(0,len(order),32):
            j=order[i:i+32];out[j]=m(*enc([rs[k] for k in j])).float().softmax(-1).cpu().numpy()
    return out
Y=lambda rs:np.array([r['y']!='none' for r in rs])
def thr(rs,s,rate):
    q=np.sort(s[~Y(rs)])[::-1];return q[int(rate*len(q))]+1e-9
def recall(rs,s,rate):
    y=Y(rs);return float((s[y]>thr(rs,s,rate)).mean()) if y.any() else 0.
B=16;steps=epochs*(len(epoch_rows())//B+1)
opt=torch.optim.AdamW([{'params':m.e.parameters(),'lr':lr},{'params':m.h.parameters(),'lr':1e-3}],weight_decay=.01)
sch=torch.optim.lr_scheduler.LambdaLR(opt,lambda i:min(1,(i+1)/(steps*.1))*max(0,1-i/steps));t0=time.time();amp=dv=='cuda';bf=amp and torch.cuda.is_bf16_supported(including_emulation=False);best=(-1,None,0);curve=[]
for ep in range(epochs):
    m.train();tot=0.
    R=epoch_rows();random.shuffle(R);R=[r for i in range(0,len(R),B*30) for r in sorted(R[i:i+B*30],key=lambda r:len(r['ctx'])*20+len(r['t']))]
    J=[R[i:i+B] for i in range(0,len(R),B)];random.shuffle(J);R=[r for b in sorted(J,key=len,reverse=True) for r in b]   # similar lengths together, batches in random order
    for i in range(0,len(R),B):
        b=R[i:i+B]
        with torch.autocast(dv,dtype=torch.float16 if amp and not bf else torch.bfloat16,enabled=amp):o=m(*enc(b,True))
        loss=torch.nn.functional.cross_entropy(o.float(),torch.tensor([soft(r) for r in b],device=dv))
        if i==0 and ep==0:scaler=torch.amp.GradScaler(dv,enabled=amp and not bf)
        v=float(loss.detach())
        if v!=v:sys.exit(f'loss became NaN at epoch {ep+1} step {i//B}')
        tot+=v;scaler.scale(loss).backward();scaler.unscale_(opt);torch.nn.utils.clip_grad_norm_(m.parameters(),1.);scaler.step(opt);scaler.update();sch.step();opt.zero_grad()
    a,b=1-pred(sdev)[:,0],1-pred(cdev)[:,0];c=1-pred(sdin)[:,0];q=(recall(sdev,a,.02)+recall(sdin,c,.02)+recall(cdev,b,.02))/3 if CONV else recall(sdev,a,.02)
    curve.append(f"{ep+1}: loss {tot/(len(R)/B):.3f} single {recall(sdev,a,.02):.2f} in chat {recall(sdin,c,.02):.2f} conv {recall(cdev,b,.02):.2f}")
    if q>=best[0]:best=(q,{k:v.detach().cpu().clone() for k,v in m.state_dict().items()},ep+1)
m.load_state_dict(best[1])
tag=f"{name.split('/')[-1]}_{'conv' if CONV else 'single'}_ctx{K}{'_fold'+FOLD if FOLD else ''}{'_soft' if E('SOFT') else ''}{'_embed' if E('EMBED') else ''}_s{seed}"
def report(P,suffix=''):
    sd,cd,st,ct=(1-P[k][:,0] for k in('sdev','cdev','stest','ctest'))
    print(f"{tag}{suffix} best epoch {best[2]}/{epochs} | "+' | '.join(curve));print(f"{tag}{suffix} train {len(epoch_rows())} {time.time()-t0:.0f}s")
    for rate in(.01,.02):
        a,b=thr(sdev,sd,rate),thr(cdev,cd,rate);y=Y(stest);z=Y(ctest);hit=ct>b
        conv=defaultdict(lambda:[False,False])
        for r,h,w in zip(ctest,hit,z):conv[r['id']][0]|=bool(w);conv[r['id']][1]|=bool(h)
        kc=Counter(r['y'] for r in ctest);kh=Counter(r['y'] for r,h in zip(ctest,hit) if h)
        good=sum(1 for w,h in conv.values() if w and h);bad=sum(1 for w,h in conv.values() if not w and h);nb=sum(w for w,_ in conv.values())
        print(f"  @{rate:.0%} single: {int((st[y]>a).sum())}/{y.sum()} false {int((st[~y]>a).sum())}/{(~y).sum()} | in conversation: {int(hit[z].sum())}/{z.sum()} false {int(hit[~z].sum())}/{(~z).sum()} | conversations: {good}/{nb} false {bad}/{len(conv)-nb} | "+' '.join(f'{c}:{kh[c]}/{kc[c]}' for c in C[1:]))
    def by_conv(rs,s):
        g=defaultdict(list)
        for r,v in zip(rs,s):g[r['id']].append((v,r['y']!='none'))
        lo=lambda v:np.log((v+1e-6)/(1-v+1e-6));out=[]
        for v in g.values():
            k=sorted((x for x,_ in v),reverse=True);out.append((k[0],lo(k[0])+.5*max(0,lo(k[1])+3) if len(k)>1 else lo(k[0]),any(w for _,w in v)))
        return np.array([o[:2] for o in out]),np.array([o[2] for o in out])
    (dx,dy),(tx,ty)=by_conv(cdev,cd),by_conv(ctest,ct)
    for j,nm in enumerate(('strongest message','two strongest')):
        t=np.sort(dx[~dy,j])[::-1];t=t[int(.05*len(t))]+1e-9
        print(f"  conversation alert by {nm}: {int((tx[ty,j]>t).sum())}/{ty.sum()} false {int((tx[~ty,j]>t).sum())}/{(~ty).sum()} | AUC {roc_auc_score(ty,tx[:,j]):.3f}")
        if j:
            lo=lambda v:np.log((v+1e-6)/(1-v+1e-6))
            for k in (0,3,10):
                e=lo(1-P[f'in{k}'][:,0]);y=Y(stest);print(f"  test v2 inside a chat, after {k} messages: {int((e[y]>t).sum())}/{y.sum()} would alert by themselves, false {int((e[~y]>t).sum())}/{(~y).sum()} (threshold {t:.2f})")
    key=defaultdict(list)
    for r,s in zip(ctest,ct):
        if r['pair']:key[(r['pair'],r['t'])].append((r['y']!='none',s))
    prs=[(max(s for w,s in v if w),max(s for w,s in v if not w)) for v in key.values() if {w for w,_ in v}=={True,False}]
    print(f"  AUC single {roc_auc_score(Y(stest),st):.3f} conversation {roc_auc_score(Y(ctest),ct):.3f} | same words, two contexts: {sum(a>b for a,b in prs)}/{len(prs)} ranked right",flush=True)
stest=[dict(ctx=[],who='',t=t,y=y) for y,t in D['tests']['new']];ctest=items(D['conv_test'])
P={k:pred(v) for k,v in dict(sdev=sdev,cdev=cdev,stest=stest,ctest=ctest,**{f'in{k}':[embed(r,random.Random(i),TOPEN,k) for i,r in enumerate(stest)] for k in(0,3,10)}).items()};report(P)
np.savez(OUT+f'scores_{tag}.npz',**P)
json.dump({k:[dict(id=r.get('id'),y=r['y'],t=r['t'],who=r['who']) for r in v] for k,v in dict(cdev=cdev,ctest=ctest,sdev=sdev).items()},open(OUT+'score_rows.json','w'),ensure_ascii=False)
if len(sys.argv)>6:
    torch.save(m.state_dict(),OUT+tag+'.pt');tok.save_pretrained(OUT+'tok_'+tag)
if FOLD:
    np.savez(OUT+f'teach_{FOLD}.npz',tr=pred(alltr),ctr=pred(allctr),pool=pred(pool))
