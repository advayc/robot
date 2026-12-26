"""Finish only real recorded simulator takes with the repository's dark backdrop.

Each shot is rendered at the source's native sixty fps. No frame interpolation,
synthetic robot animation, soundtrack, or speed changes are added.
"""
import argparse
import json
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'artifacts/film/phase-demos'
WIDTH, HEIGHT, FPS = 1920, 1080, 60


def ffmpeg(*args):
    subprocess.run(['ffmpeg', '-v', 'error', '-y', *map(str, args)], check=True)


def probe(path):
    result = subprocess.check_output(['ffprobe', '-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate,avg_frame_rate,nb_read_frames,duration,codec_name', '-of', 'json', str(path)])
    return json.loads(result)['streams'][0]


def background_image(path):
    # Use the user's existing wallpaper without ANY title, phase, caption,
    # logo, footer, or developer-preview annotation. The recorded UI is the film.
    with Image.open(ROOT / 'film/dark.png') as image:
        backdrop = ImageOps.fit(image.convert('RGB'), (WIDTH, HEIGHT), Image.Resampling.LANCZOS)
    backdrop.save(path)


def mask_image(width, height, path):
    mask = Image.new('L', (width * 2, height * 2), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, width*2 - 1, height*2 - 1), radius=38, fill=255)
    mask.resize((width, height), Image.Resampling.LANCZOS).save(path)


def finish(shot):
    shot_id = shot['id']
    capture = OUT / f'{shot_id}.mp4'
    proof = json.loads(capture.with_suffix('.json').read_text())
    source = probe(capture)
    assert source['r_frame_rate'] == source['avg_frame_rate'] == '60/1', source
    frames = int(source['nb_read_frames'])
    assert frames == proof['frames'] and proof['fps'] == FPS and not proof['errors']
    assert proof['final']['state'] == shot.get('expectedState', 'done')
    length = frames / FPS
    background = OUT / f'{shot_id}-background.png'
    mask = OUT / f'{shot_id}-mask.png'
    background_image(background)
    mask_image(source['width'], source['height'], mask)
    # A genuine continuous cosine ease into the running interface, then hold.
    # No crop: UI and status remain legible throughout.
    ease = f'(1-cos(PI*clip((t-0.12)/{max(0.8,length*0.34):.4f},0,1)))/2'
    shift = int(shot.get('pan', 30))
    assert abs(shift) <= 55
    name = OUT / f'{shot_id}-clean-60fps.mp4'
    ffmpeg('-loop',1,'-framerate',FPS,'-i',background,'-i',capture,'-loop',1,'-framerate',FPS,'-i',mask,
           '-filter_complex_threads',3,'-filter_complex',
           '[1:v][2:v]alphamerge[window];'
           f"[window]scale=w='trunc((1450+270*({ease}))/2)*2':h=-2:eval=frame:flags=lanczos[ui];"
           f"[0:v][ui]overlay=x='(W-w)/2+{shift}*({ease})':y='(H-h)/2':eval=frame,format=yuv420p,setsar=1",
           '-an','-frames:v',frames,'-c:v','libx264','-threads',4,'-preset','fast','-crf','17','-movflags','+faststart',
           name)
    final = probe(name)
    assert final['r_frame_rate'] == final['avg_frame_rate'] == '60/1'
    assert final['width'] == WIDTH and final['height'] == HEIGHT and int(final['nb_read_frames']) == frames
    # Decode the finished output; FFmpeg will exit nonzero for any corrupt frame.
    ffmpeg('-i', name, '-f', 'null', '-')
    # Two representative review stills are deliberate artifacts, not new renders.
    for label, second in [('start', min(length*.1,0.5)),('end',max(0,length-0.35))]:
        ffmpeg('-ss',second,'-i',name,'-frames:v',1,OUT / f'{shot_id}-{label}.jpg')
    print(json.dumps({'file':str(name),'native_capture_frames':frames,'duration_seconds':length,'source':source,'rendered':final,'final_simulator_state':proof['final']}, indent=2),flush=True)
    return name


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest',type=Path,nargs='?',default=ROOT/'film/phase-sequence.json')
    parser.add_argument('--shot')
    args=parser.parse_args()
    shots=json.loads(args.manifest.read_text())['shots']
    selected=[shot for shot in shots if not args.shot or shot['id']==args.shot]
    assert selected, 'No selected shots'
    for shot in selected:
        finish(shot)
