# 许可证清单

版本和许可证读自本机已安装的包，核对日期 2026-12-24。

## 运行时用到的包

| 包 | 核对的版本 | 许可证 | 用途 |
|---|---|---|---|
| mujoco | 4.2.0 | Apache-2.0 | 物理仿真和渲染 |
| numpy | 2.4.6 | BSD-3-Clause，另含 0BSD、MIT、Zlib、CC0-1.0 部分 | 数值计算 |
| scipy | 1.16.0 | BSD | 旋转、滤波、统计检验 |
| opencv-python-headless | 4.11.0.86 | Apache-2.0 | 棋盘格检测和标定 |
| trimesh | 5.2.6 | MIT | 生成和检查网格 |
| pillow | 11.3.0 | MIT-CMU | 图片标注 |
| imageio | 2.39.0 | BSD-2-Clause | 写视频 |
| av | 16.0.1 | BSD-3-Clause | 视频编码 |
| pytest（只用于测试） | 8.4.2 | MIT | 测试 |
| pyarrow（只用于转换公开数据和测试） | 20.0.0 | Apache-2.0 | 读 Parquet 文件 |

安装 `mujoco` 时还会带上四个包：mujoco-core（Apache-2.0）、glfw（MIT）、pyopengl（BSD-3-Clause）和 mujoco-studio。最后一个本机没有装，许可证没有核对。

`av` 的安装包里带有 FFmpeg 和 x264 的二进制文件，它们的许可证没有核对。本仓库不分发这些文件，只在本机用来生成视频。

## 随仓库分发的代码

| 文件 | 来源 | 许可证 |
|---|---|---|
| `web/vendor/three.min.js` | three.js r146 | MIT，文件头保留了版权声明 |

方案设计、任务库、数据回放和数据集四页没有引入新的代码库。计算、三维场景、Excel 和 MP4 的解析、导出都是本仓库自己的代码。Node.js 只在本机用来跑测试和 `scripts/capture_plans.js`，不随仓库分发。

## 模型和图片

| 文件 | 来源 | 状态 |
|---|---|---|
| `assets/human/human_model.json`、`web/human_data.js` | 由本仓库的 `scripts/build_human.py` 生成 | 自有。体段长度取自 Drillis 和 Contini（1966）的人体比例表，经 Winter《Biomechanics and Motor Control of Human Movement》转引。只用了比例数值，没有使用任何第三方人体模型、扫描数据或贴图 |
| 采集员的动作 | 由 `web/js/task/motion.js` 计算 | 自有。没有使用动作捕捉数据或动作库 |
| 三个采集场景的家具、货物和纹理 | 由 `web/js/task/scene_library.js` 和 `web/js/viewer/parts_mesh.js` 生成 | 自有。尺寸是常见规格，没有使用下面 12 个来源待确认的模型 |
| `outputs/samples/REC-DEMO-01/`、`web/sample_recording*.js` | 由 `scripts/build_sample_recording.py` 用 MuJoCo 生成 | 自有。没有真人、真实场地和第三方素材 |
| `assets/tasks/sample_tasks.csv`、`outputs/sample_ledger.json` | 自己编写，录制记录由 `src/umi_gripper_lab/sample_ledger.py` 随机生成 | 自有，全部虚构。没有使用任何公司的任务清单、客户信息或内部数据 |
| `tests/fixtures/task_list.xlsx` | 用 openpyxl 3.1.5（MIT）生成的测试文件 | 自有。openpyxl 只在生成时用过，运行和测试都不需要 |
| `assets/gripper_parts/*.obj` | 由本仓库的 `cad_gripper.py` 生成 | 自有。外形参考了 Orbbec UMI F-3 的公开图片，不是官方模型 |
| `assets/task_objects/sculta_*.obj`，12 个 | 文件头写着 `Exported by sculta-core 0.4` | **来源和许可证待确认** |
| `outputs/media/` | 由本仓库的脚本渲染 | 自有，其中部分旧文件没有重新生成 |

## 只在本机用过的公开数据

用来核对数据回放页，没有放进仓库，也不随网页分发。仓库里只有核对得出的数字。

| 数据 | 来源和版本 | 许可证 | 用到的部分 |
|---|---|---|---|
| Physical-AI-UMI-bottle-opening-with-left-gripper | [DecisionFacts，Hugging Face](https://huggingface.co/datasets/DecisionFacts/Physical-AI-UMI-bottle-opening-with-left-gripper)，提交 `444d35a`，2026-12-25 下载并核对大小和 SHA-256 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 16 个文件，389 MB，其中一条双手演示 |
| mobile_umi_test_3 | [starpilot-ai，Hugging Face](https://huggingface.co/datasets/starpilot-ai/mobile_umi_test_3)，提交 `bd2f415`，2026-12-25 下载并核对大小和哈希 | 说明页标为 [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)，没有正文，见下面 | 11 个文件，135 MB，其中装袋和装箱两段 |

### Physical-AI-UMI-bottle-opening-with-left-gripper

署名：DecisionFacts（Deepak Mehta、Sreeram B Unni、Prabhu Raghav、Sriram Gopalan）。CC BY 4.0 允许使用、修改和再分发，条件是署名、附上许可证链接并说明做过什么修改。转换脚本会把来源、署名和修改内容写进每条录制的 `manifest.json`。

做过的修改：视频缩小到 960×720 并重新编码，每两帧留一帧；由相机位姿按夹爪的固定尺寸算出指尖位姿；由指尖标签算出开口；截到两台相机都在录的一段。没有补帧，没有平滑。

画面里拍到了操作的人和旁边坐着的人，有的能看清脸。以后如果要把这些画面放进仓库或公开展示，要先另外确认。

### mobile_umi_test_3

**许可证只有一个标签。** 说明页开头写着 `license: apache-2.0`，数据集里没有许可证正文。LeRobot 的上传函数默认就填这个值（2026-12-25 查看它的源码），所以不一定是发布者特意选的。发布账号的主页指向 starpilot.ai，没有找到从那边指回来的链接，不能确认是官方账号。

署名：mobile_umi_test_3，Starpilot（Hugging Face 账号 starpilot-ai）。来源、署名、许可证的情况和修改内容写在每条录制的 `manifest.json` 里。

做过的修改：视频按原来的 640×400 重新编码；每帧和每行改用数据集自己测的曝光时间；手的朝向转到本项目的坐标轴；数据集标为补出来的值没有写入。没有补帧，没有平滑。头戴相机的内参数据集没有给，是根据标记块推算的，标为 Estimated。右侧头戴相机的视频没有下载。

画面里有操作的人的手和身体，旁人的脸只做了轻度模糊。画面不放进仓库，也不公开展示。以后要用，先向发布者确认许可证。

### 用到的尺寸

`scripts/convert_umi_recording.py` 里的夹爪尺寸取自 [Universal Manipulation Interface](https://github.com/real-stanford/universal_manipulation_interface)（MIT），只用了数值，没有复制代码。

## 仓库自身

仓库还没有 `LICENSE` 文件。没有许可证时，别人可以看，但不能合法地使用、修改或再分发。
