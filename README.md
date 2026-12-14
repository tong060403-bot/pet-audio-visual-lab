# 宠物声音分离与异常初筛

一个把 AudioSep、音频抽取和浏览器可视化串联起来的本地演示网站。

## 功能

- 只上传一个原始音频或视频
- 使用 FFmpeg 自动提取并统一音轨
- 使用 AudioSep 按英文 Text Query 分离目标宠物声音
- 分离完成后显示原音/分离音双轨波形、频谱、参数和播放控件
- 给出“正常 / 异常候选 / 不确定”三态初筛和判断依据
- 支持导出双栏对比图

## 技术栈

- 前端：HTML、CSS、JavaScript、Web Audio API、Canvas
- 服务端：FastAPI、Uvicorn
- 音轨处理：FFmpeg
- 声音分离：AudioSep
- 初筛：基于有效发声时长、能量事件、RMS、峰值和过零率的可解释规则

## 运行准备

1. 安装 Python 依赖：

   ```bash
   python3 -m pip install -r requirements.txt
   ```

2. 安装 FFmpeg，确保 `ffmpeg` 在 `PATH` 中；也可以通过 `FFMPEG_BIN` 指定路径。

3. 单独克隆 AudioSep，并按其说明下载模型权重：

   ```bash
   git clone https://github.com/Audio-AGI/AudioSep.git
   ```

   需要准备 `config/audiosep_base.yaml` 与 `checkpoint/audiosep_base_4M_steps.ckpt`。

4. 通过环境变量指定 AudioSep 目录：

   ```bash
   export AUDIOSEPS_DIR=/path/to/AudioSep
   ```

## 启动

```bash
PYTHON_BIN=python3 ./start.sh
```

打开：`http://127.0.0.1:8768/`

不要直接双击 `index.html`；页面依赖本地 API，必须通过上述 HTTP 地址访问。

## 目录说明

- `index.html`：页面结构
- `styles.css`：页面样式
- `app.js`：上传、播放、波形、频谱、三态初筛和图片导出
- `server.py`：FastAPI 服务和 AudioSep 调用
- `start.sh`：本地启动脚本

测试音频、视频、模型权重、`samples/` 和 `generated/` 均不纳入 Git 仓库。

## 初筛说明

当前判断是课程项目中的启发式异常候选初筛，不是医学诊断，也不替代人工复核。
