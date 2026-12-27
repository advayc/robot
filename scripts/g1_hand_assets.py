"""Export the articulated wrists, palms and fingers in their MuJoCo body frames."""
import json
import subprocess

import mujoco as mj

from g1_assets import BASE, DEST, FOLDER, REPO, REV, source, visuals


def main():
    source()
    model = mj.MjModel.from_xml_path(str(REPO / FOLDER / 'g1_with_hands.xml'))
    for g in range(model.ngeom):
        name = model.body(model.geom_bodyid[g]).name
        if '_hand_' not in name and not name.endswith('_wrist_yaw_link'):
            model.geom_group[g] = 0
    bodies, triangles = visuals(model, DEST / 'g1-hands.glb')
    assert len(bodies) == 16
    manifest = dict(sourceRevision=REV, sourcePath=FOLDER + '/g1_with_hands.xml',
                    license='BSD-3-Clause', renderedBodies=bodies, visualTriangles=triangles)
    (DEST / 'g1-hands.json').write_text(json.dumps(manifest))
    subprocess.run(['node', 'scripts/compress-unitree.mjs', 'g1-hands'], cwd=BASE, check=True)


if __name__ == '__main__':
    main()
