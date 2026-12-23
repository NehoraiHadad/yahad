"""export.py <hf model> <state.pt|-> <out prefix>: ONNX + int8 for the context classifier"""
import sys,torch,os
from transformers import AutoModel
from onnxruntime.quantization import quantize_dynamic,QuantType
name,st,out=sys.argv[1:4]
torch.nn.functional.rms_norm=lambda x,shape,weight=None,eps=None:x*torch.rsqrt(x.pow(2).mean(-1,keepdim=True)+(eps or 1e-6))*weight   # same maths, operators ONNX knows
if 'neodicta' in name:base=AutoModel.from_pretrained(name,trust_remote_code=True)
else:base=AutoModel.from_pretrained(name,attn_implementation='eager')
def fix_positions(b):
    """Newer transformers versions leave neodictabert's position tables (not stored in the checkpoint) uninitialised."""
    if hasattr(b,'freqs_cos'):
        h=b.config.hidden_size//b.config.num_attention_heads//2;f=1./(10000.**(torch.arange(h).float()/h));a=torch.outer(torch.arange(b.config.max_length).float(),f)
        d=max(float((b.freqs_cos.cpu().float()-a.cos()).abs().nan_to_num(9.,9.,9.).max()),float((b.freqs_sin.cpu().float()-a.sin()).abs().nan_to_num(9.,9.,9.).max()));print('position tables were','fine' if d<1e-2 else 'BROKEN, rebuilt')
        b.freqs_cos=a.cos().to(b.freqs_cos.device);b.freqs_sin=a.sin().to(b.freqs_sin.device)
    return b
base=fix_positions(base)
class M(torch.nn.Module):
    def __init__(s):super().__init__();s.e=base;s.h=torch.nn.Linear(base.config.hidden_size,6)
    def forward(s,input_ids,attention_mask,target_mask):
        o=s.e(input_ids=input_ids,attention_mask=attention_mask).last_hidden_state;w=target_mask[...,None].float();return s.h((o*w).sum(1)/w.sum(1)).softmax(-1)
m=M().float()
if st!='-':print(m.load_state_dict(torch.load(st,map_location='cpu'),strict=False))
m.eval();print('params',sum(p.numel() for p in m.parameters())/1e6)
x=torch.randint(5,1000,(2,40));a=torch.ones_like(x);t=a.clone()
torch.onnx.export(m,(x,a,t),out+'.onnx',input_names=['input_ids','attention_mask','target_mask'],output_names=['p'],dynamic_axes={k:{0:'b',1:'n'} for k in('input_ids','attention_mask','target_mask')},opset_version=17,dynamo=False)
quantize_dynamic(out+'.onnx',out+'.q8.onnx',weight_type=QuantType.QInt8,per_channel=False)
print(os.path.getsize(out+'.q8.onnx')/1e6,'MB')
import onnxruntime as ort,numpy as np
s=ort.InferenceSession(out+'.q8.onnx');print('max diff to float',np.abs(s.run(None,dict(input_ids=x.numpy(),attention_mask=a.numpy(),target_mask=t.numpy()))[0]-m(x,a,t).detach().numpy()).max())
