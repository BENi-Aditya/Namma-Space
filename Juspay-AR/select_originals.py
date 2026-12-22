"""Use the finals selector with sequential decoding instead of repeated HEVC seeks."""
from pathlib import Path
import cv2,sys,json,os,shutil
base=Path(__file__).resolve().parent
sys.path.insert(0,str(base.parent/'finals-checkout-hAVqt3/scripts/pipeline'))
import select_frames_opencv as pipeline
from extract_selected_frames import extract
cv2.setNumThreads(2)
original=cv2.VideoCapture
class Reader:
    def __init__(self,path):
        self.cap=original(path);self.idx=0
    def __getattr__(self,k):return getattr(self.cap,k)
    def set(self,key,i):
        assert key==cv2.CAP_PROP_POS_FRAMES and i>=self.idx
        while self.idx<i:
            if not self.cap.grab():raise RuntimeError(f'decode failed at {self.idx}')
            self.idx+=1
        return True
    def read(self):
        ok,frame=self.cap.read()
        if not ok:raise RuntimeError(f'failed frame {self.idx}')
        if not report.exists():
            if not cv2.imwrite(str(cache/f'{self.idx}.jpg'),frame,[cv2.IMWRITE_JPEG_QUALITY,95]):raise OSError('candidate write')
        self.idx+=1
        return ok,frame
class Selected:
    def __init__(self,path):pass
    def isOpened(self):return True
    def set(self,key,i):self.i=i
    def read(self):return True,cache/f'{self.i}.jpg'
    def release(self):pass
def link(target,path,*args):
    target=Path(target)
    if not target.exists():os.link(path,target)
    return True
for id in sys.argv[1:]:
    assert id.isdigit()
    movie=base/f'IMG_{id}.MOV'
    d=base/'work/production'/id
    cache=d/'candidates';cache.mkdir(exist_ok=True,parents=True)
    report=d/'selection.json'
    cv2.VideoCapture=Reader
    cv2.imwrite=orig_write=globals().get('write_original',cv2.imwrite)
    write_original=orig_write
    if not report.exists():
        data=pipeline.analyse_and_select(str(movie),analysis_fps=4,max_gap=1,min_gap=.25,min_matches=20,min_inlier_ratio=.2,min_movement=5,max_movement=120,hard_gap_multiplier=2)
        temp=d/'selection.tmp';temp.write_text(json.dumps(data,indent=2));temp.rename(report)
    cv2.VideoCapture=Selected
    cv2.imwrite=link
    extract(str(movie),str(report),str(d/'images'))
    cv2.imwrite=orig_write
    cv2.VideoCapture=original
    print(id,'selected',flush=True)
