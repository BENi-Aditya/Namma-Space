"""quick.py <jobs dir> <scene> : careful (incremental) solve with sensible stopping rules; no global solver"""
import os, sys, pathlib
H = pathlib.Path('/workspace/video_to_model'); s = (H / 'solve.py').read_text()
a = "o.mapper.abs_pose_min_num_inliers = 40"; assert a in s
s = s.replace(a, a + """; o.ba_global_function_tolerance = 1e-5; o.ba_global_max_num_iterations = 20; o.ba_global_max_refinements = 2; o.ba_local_function_tolerance = 1e-5; o.ba_local_max_num_iterations = 15
    o.ba_global_frames_freq = 4000; o.ba_global_points_freq = 4000000; o.ba_global_frames_ratio = 1.25; o.ba_global_points_ratio = 1.25; o.mapper.ba_global_ignore_redundant_points3D = True""")
for x in ("o.ba_global_frames_ratio = 1.2; o.ba_global_points_ratio = 1.2; ",): assert x in s; s = s.replace(x, '')
i = s.index("if first is not None:"); j = s.index("if not cands: log"); s = s[:i] + s[j:]
os.environ['JOBS'] = sys.argv[1]; sys.argv = ['solve.py', 'map', sys.argv[2]]; exec(compile(s, 'solve', 'exec'))
