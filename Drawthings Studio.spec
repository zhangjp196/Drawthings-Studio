# -*- mode: python ; coding: utf-8 -*-
import sys
import tomllib
from pathlib import Path

from PyInstaller.utils.hooks import collect_all
from PyInstaller.utils.hooks import copy_metadata, collect_data_files

# 版本号唯一来源：pyproject.toml（SPECPATH 由 PyInstaller 注入 = spec 所在目录 = 项目根；
# runpy 等非常规执行时回退 cwd），避免与 pyproject 双处手改漂移。
try:
    _spec_root = Path(SPECPATH)
except NameError:
    _spec_root = Path.cwd()
VERSION = tomllib.loads((_spec_root / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]

# 平台分支：同一份 spec 在三平台原生 runner 上各自构建（PyInstaller 不支持交叉编译）。
IS_MAC = sys.platform == "darwin"
IS_WIN = sys.platform.startswith("win")
# 图标：macOS 用 .icns、Windows 用 .ico；Linux 冻结产物无桌面图标概念（None = 用默认）。
ICON = "assets/Drawthings.icns" if IS_MAC else ("assets/Drawthings.ico" if IS_WIN else None)

datas = [('static', 'static')]
binaries = []
# drawthings-py 通过 importlib.resources 动态读取命名空间目录中的证书、配置和预设。
# 需要保留目录结构，供冻结后的命名空间包及其资源访问使用。
hiddenimports = ['drawthings_py', 'drawthings_py.resources']
datas += collect_data_files('drawthings_py', includes=['resources/**'])
datas += copy_metadata('genai_prices')
datas += copy_metadata('pydantic_ai_slim')
datas += copy_metadata('pydantic_ai')
datas += copy_metadata('pydantic_graph')
datas += copy_metadata('pydantic_evals')
datas += copy_metadata('logfire_api')
tmp_ret = collect_all('pywebview')
datas += tmp_ret[0]; binaries += tmp_ret[1]; hiddenimports += tmp_ret[2]
# OpenCV（抽帧 / 无 ffmpeg 时合成视频）：惰性导入，需显式声明让 PyInstaller 收集
hiddenimports += ['cv2', 'numpy']
# imageio-ffmpeg：自带静态 ffmpeg（合成含音轨视频、无需系统安装 ffmpeg）
if_ret = collect_all('imageio_ffmpeg')
datas += if_ret[0]; binaries += if_ret[1]; hiddenimports += if_ret[2]


a = Analysis(
    ['app.py'],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['tkinter', 'logfire'],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='Drawthings Studio',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=ICON,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    upx_exclude=[],
    name='Drawthings Studio',
)
# macOS 专属 .app 包装；Windows/Linux 产物为 COLLECT 目录（exe / 可执行文件 + 依赖）。
if IS_MAC:
    app = BUNDLE(
        coll,
        name='Drawthings Studio.app',
        icon='assets/Drawthings.icns',
        bundle_identifier='com.drawthings.studio',
        version=VERSION,
    )
