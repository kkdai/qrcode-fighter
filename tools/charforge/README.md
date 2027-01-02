# charforge

Blender scripts that build the fighters, the crowd, the rainy street court and the button icons, and pack them into `public/sprites`, `public/stage` and `public/ui`.

The designs are original. The bodies come from MPFB (MakeHuman); skins, hair, garments and some props come from CC0 packs. No art from other games is used.

## Work folder

Set `CHARFORGE_WORK` to a folder outside the repo (or `.audit/blender`, which is ignored). It holds:

- `user/`: an isolated Blender profile with the MPFB 2.0.18 extension installed (`BLENDER_USER_RESOURCES=$CHARFORGE_WORK/user blender --command extension install-file -r user_default --enable mpfb.zip`).
- `packs/<name>/`: unpacked CC0 asset packs from https://static.makehumancommunity.org/assets/assetpacks.html: `makehuman_system_assets`, `skins01`, `skins02`, `bodyparts05`, `equipment01`, `suits02`, `shirts01`, `pants01`, `shoes01`, `dress01`.
- `tex/<name>/`: CC0 textures (`Diffuse.jpg`, `Rough.jpg`) and glTF models from https://polyhaven.com. `stage.py` names the ones it needs.

Tested with Blender 5.3.1 on macOS.

## Build

```sh
export CHARFORGE_WORK=$PWD/.audit/blender
tools/charforge/run.sh design.py                # fighters -> <name>.blend
tools/charforge/run.sh anim.py                  # 18 actions + recolor masks -> frames/
tools/charforge/run.sh closeups.py              # HUD portraits (19th action) + special-move figures
node tools/charforge/pack.mjs $CHARFORGE_WORK/frames
node tools/charforge/effects.mjs                # projectiles and traps

CH="0 1 2 3 4 5 6 7" tools/charforge/run.sh villagers.py
BLENDER_USER_RESOURCES=$CHARFORGE_WORK/user blender -b -P tools/charforge/stage.py
node tools/charforge/stagepack.mjs

blender -b -P tools/charforge/buttons.py        # fist and shield
node tools/charforge/icons.mjs                  # public/ui/icons.webp
```

`CH=knight` limits `run.sh` to one fighter. `PASS=full Q=.5 SPP=32` gives a fast preview of the whole stage. `npm run check:sprites` validates the result.
