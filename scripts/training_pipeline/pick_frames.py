"""pick2.py <video> <out_dir> <window_s> <sony|hlg>: sharpest frame per window, one fixed colour conversion, 1600x900."""
import sys, os, json, subprocess, numpy as np, cv2
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import grade as G
video, out, win, kind = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4]
os.makedirs(out)
r = subprocess.run(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=avg_frame_rate','-of','csv=p=0',video],capture_output=True,text=True).stdout.strip().strip(',')
a, b = r.split('/'); fps = float(a) / float(b)
W, H = 960, 540
p = subprocess.Popen(['ffmpeg','-v','error','-i',video,'-map','0:v:0','-fps_mode','passthrough','-vf',f'scale={W}:{H},format=gray','-f','rawvideo','-'],stdout=subprocess.PIPE,stdin=subprocess.DEVNULL)
sc = []
while True:
    d = p.stdout.read(W*H)
    if len(d) < W*H: break
    sc.append(float(cv2.Laplacian(cv2.GaussianBlur(np.frombuffer(d,np.uint8).reshape(H,W),(3,3),0),cv2.CV_32F).var()))
p.wait(); n = len(sc); w = max(1, round(win*fps)); print(video, n, 'frames', round(fps,3), 'fps, window', w, flush=True)
keep = [i + int(np.argmax(sc[i:i+w])) for i in range(0, n, w)]
keep = sorted(set(keep)); ks = set(keep)
vf = 'scale=1600:900:flags=lanczos,format=bgr24' if kind == 'sony' else 'zscale=w=1600:h=900:f=lanczos:t=linear:npl=230,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:param=0.5:desat=0:peak=5,zscale=t=bt709:m=bt709:r=pc,format=yuv444p,eq=saturation=0.8,format=bgr24'
man = []
CH = 60
for c in range(0, len(keep), CH):
    part = keep[c:c+CH]; t0 = max(0, part[0]/fps - 2.0); base = None
    f0 = part[0]; expr = '+'.join(f'eq(n,{k-f0})' for k in part)
    # trim by frame time, half a frame early, then count from the first kept frame
    q = subprocess.Popen(['ffmpeg','-v','error','-ss',f'{max(0,(f0-0.5)/fps):.6f}','-i',video,'-map','0:v:0','-fps_mode','passthrough','-vf',f"select='{expr}',{vf}",'-frames:v',str(len(part)),'-f','rawvideo','-'],stdout=subprocess.PIPE,stdin=subprocess.DEVNULL)
    for k in part:
        d = q.stdout.read(1600*900*3)
        if len(d) < 1600*900*3: print('short read at', k, flush=True); break
        im = np.frombuffer(d,np.uint8).reshape(900,1600,3)
        if kind == 'sony': im = G.grade(im, 1.7)
        s = float(cv2.Laplacian(cv2.cvtColor(cv2.resize(im,(W,H)),cv2.COLOR_BGR2GRAY),cv2.CV_32F).var())
        name = f'frame_{len(man)+1:05d}.jpg'
        cv2.imwrite(os.path.join(out,name), im, [cv2.IMWRITE_JPEG_QUALITY,95])
        man.append({'file':name,'source_frame':k,'time':round(k/fps,3),'sharpness':round(sc[k],1)})
    q.stdout.close(); q.kill(); q.wait()
    if c % 300 == 0: print(len(man), '/', len(keep), flush=True)
json.dump({'video':os.path.basename(video),'window_seconds':win,'frames':man}, open(os.path.join(out,'manifest.json'),'w'), indent=1)
print('DONE', len(man), flush=True)
