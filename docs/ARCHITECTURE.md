# 架构说明

Python 负责物理仿真、测量和判断，把结果写成 JSON。网页是静态的，读这些结果，另外在浏览器里跑六样东西：运动学预览、机位方案的计算、工单流程、录制的导入和检查、任务分析、数据集的挑选和结算。

## 数据怎么流动

```text
configs/  门槛、归因规则、客户订单、工单步骤
   │
   ▼
MuJoCo 采集 ──► 处理程序 ──► 机械臂重放 ──► 指标 ──► 逐项检查 ──► 四项判断 ──► 归因 ──► 工单
   │                                                                                 │
   └── 轨迹 ──► outputs/physics_trajectories.json          outputs/pilot_batch*.json ◄┘
                        │                                          │
                        ▼                                          ▼
                 web/physics_data.js                          web/data.js
                        │                                          │
                        ▼                                          ▼
                    物理验证页                                  质量中心页 ──► 工单状态、人工复核（浏览器本地）
```

采集预览页和方案设计页不在这条线上。它们在浏览器里实时计算，结果不进入质量中心。

方案设计页的数据这样流动：

```text
configs/capture_designer.json   相机类型、验收要求、指标定义
assets/human/human_model.json   人体模型
            │
            ▼
场景和任务 ──► 连续动作 ──► 按 5 帧/秒取样 ──► 每台相机的射线结果 ──► 合并、事件、热力图 ──► 对比和导出
     │                                                ▲
     └────────── 同一份几何体，画面和射线共用 ──────────┘
```

`scripts/capture_plans.js` 在 Node.js 里跑同一套模块，把内置方案的结果写进 `outputs/capture_plans.json`，供文档引用。测试会重新计算一遍并比较。

任务库、数据回放和数据集三页共用一个项目库：

```text
assets/tasks/sample_tasks.csv     示例任务
outputs/sample_ledger.json        示例录制记录（虚构）
configs/  task_library、dataset_rules、recording_checks
            │
            ▼
       web/library_data.js ──► 项目库 library.js ──► desk.js：进度、挑选、缺口、优先级 ──► 任务库页、数据集页
                                  ▲      │                                                  │
本地文件 ──► 数据回放页 ──► 检查和标注 ──加入数据集─┘      └── 浏览器本地存储、撤销、项目文件 ◄───────────┘
```

任务库和数据集互相影响：任务的进度来自录制记录，优先级要看订单缺什么，补采计划又按任务的优先级分配。所以两页的结果都由 `desk.js` 统一计算，项目库一变就全部作废重算。

`scripts/dataset_demo.js` 同样在 Node.js 里跑这套模块，把示例订单的结果写进 `outputs/dataset_demo.json`，供文档引用。

真实录制先在本机转换，再导入页面：

```text
UMI / TRUMI 演示文件夹 ──► scripts/convert_umi_recording.py ──► MP4、CSV、manifest.json、calibration.json ──► 数据回放页
头戴相机加双夹爪的 LeRobot 数据集 ──► scripts/convert_mobile_umi_recording.py ──► 同上
                                                                              │
                                                                              └──► scripts/check_recording.js：放进已知的时差和问题，核对页面用的同一套模块
```

转换出的录制放在仓库外面，不提交。

## Python 部分

| 文件 | 职责 |
|---|---|
| `simulation/episode.py` | 一条录制：手持采集，三路带各自时钟的传感器记录，再用录下的数据驱动机械臂重放 |
| `simulation/task_fsm.py` | 任务状态机 |
| `simulation/device_check.py` | 棋盘格误差和指尖对点两项设备检查 |
| `simulation/processing.py` | 处理程序，其中一个版本故意带丢帧缺陷 |
| `simulation/batches.py` | 两批样本的配置：谁、用哪台设备、采哪个任务、注入什么故障 |
| `quality/metrics.py` | 从录制计算每个指标 |
| `quality/gates.py` | 指标和门槛比较，得到达标、不达标、算不出、不适用 |
| `quality/verdict.py` | 技术质量、任务结果、行为类型、能否交付 |
| `quality/attribution.py` | 归因 |
| `quality/workorder.py` | 把归因结论合并成工单 |
| `simulation/recording.py` | 生成示例录制：四路视频、IMU、夹爪、位姿和标定，并故意放进丢帧和时差 |
| `sample_ledger.py` | 按写明的概率生成虚构的录制记录 |
| `pilot_batch.py` | 把上面这些串起来，生成两批样本 |
| `gate_evidence.py` | 门槛依据实验 |
| `calibration.py`、`sim_collect.py`、`sim_replay.py`、`bimanual_sim.py` | 1.0 版的标定、采集、重放和双手实验，保留 |
| `paths.py` | 找到仓库根目录，在相对路径和绝对路径之间转换 |

## 网页部分

网页用普通脚本而不是 ES 模块，因为浏览器不允许双击打开的页面加载模块。所有模块挂在 `window.EDL` 下，其中不依赖页面的部分也能被 Node.js 直接加载和测试。

| 目录 | 职责 |
|---|---|
| `js/core/` | 文字格式、来源标签、导出；本地存储。地址带 `?demo` 时只存在内存里，其他文件不要直接用 `localStorage` |
| `js/camera/` | 传感器时钟模型；方案设计的相机模型、可见率、方案对比、推荐和导出 |
| `js/task/` | 方案设计的场景、人体骨架、动作生成、找路和项目文件；任务清单的读写、Excel 解析、相似度和优先级 |
| `js/recording/` | 录制的导入、MP4 帧时间表、对时、检查、标注和报告 |
| `js/dataset/` | 项目库、数据对象、挑选、补采计划、成本结算、版本交付和导出 |
| `js/simulation/` | 状态机、运动学规则、爪子碰到东西的判断、手动操控、演示动作、物理轨迹解码 |
| `js/quality/` | 门槛比较、抖动、订单判断、工单规则、本地存储 |
| `js/viewer/` | 三维场景、夹爪、人物、曲线，方案设计的画面和像素复核，录制的视频墙和时间轴。整个页面共用一个 WebGL 上下文 |
| `js/views/` | 八个页面和工单面板。`*_panels.js` 只生成页面内容，`*_view.js` 处理操作。`tour.js` 是三分钟演示，只按页面上已有的按钮；改了这些按钮要把演示走一遍 |
| `app.js` | 分批加载脚本、页面切换、主题、每帧刷新 |

### 加载顺序

全部代码和数据压缩后约 0.9 MB，示例录制另有 1.5 MB。等全部下载完再显示，慢的网络上首页要等 8 秒。所以脚本分四批，先到先用：

| 批次 | 内容 | 压缩后 |
|---|---|---|
| 1 | 首页（采集预览）要用的，最后是 `app.js` | 279 KB |
| 2 | 数据回放和三分钟演示 | 127 KB |
| 3 | 质量中心、任务库、数据集、物理验证、3D 资产 | 55 KB |
| 4 | 方案设计。直接打开这一页时，排在第二、三批前面 | 102 KB |

- 第一批到齐就打开首页。后三批在 `index.html` 里写成 `type="later"`，浏览器自己不会下载，由 `app.js` 依次加载。直接打开别的页面时先显示“正在加载这个页面…”，那一页的脚本到了再显示。
- 只有一个页面要用的大文件不列在 `index.html` 里，打开那一页时才加载：`physics_data.js`（物理验证）和 `human_data.js`（方案设计）。
- 示例录制拆成五个文件。`sample_recording.js` 是全部数据，加上每路视频开头的帧时间表，约 131 KB，到了就能显示轨迹、时间轴和曲线。四路画面各一个文件，同时请求，服务器按顺序发来，没到的格子里写“正在下载画面…”。拆开只影响下载，合起来和 `outputs/samples/` 里的文件逐字节相同，检查和对时的结果不变。
- 从网址打开首页时，全部脚本到齐后，会在后台先下载演示页、示例录制和上面两个大文件，点“三分钟演示”就不用再等。一次只下载一个：全部同时开始会占满网络，这时点什么都要等它们下载完才有反应。访客开了省流量模式就不下载。
- 每个地址后面带版本号，例如 `app.js?v=3.0.2`。GitHub Pages 让浏览器把文件留 10 分钟，没有版本号时，刚看过旧版的人刷新会拿到新页面和旧脚本，页面打不开。发布新版本时，把 `index.html` 里的版本号全部替换，和 `pyproject.toml`、更新记录一致，`tests/test_web.py` 会核对。
- 加新脚本时，列在用到它的模块前面。加新页面时，在 `app.js` 里用 `page()` 登记入口和它要的数据。入口要列在它用到的所有模块后面，因为入口一到，页面就会打开。`tests/test_web.py` 会检查这个顺序和前两批的大小。

## 两种语言里的同一套规则

有几条规则在 Python 和 JavaScript 里各有一份，因为人工复核和工单复验发生在浏览器里，结论要马上更新。两边用同一份用例文件对照，任何一边改了规则而另一边没改，测试就会失败。

| 规则 | Python | JavaScript | 共用用例 |
|---|---|---|---|
| 任务状态机 | `simulation/task_fsm.py` | `js/simulation/task_fsm.js` | `tests/fixtures/fsm_cases.json` |
| 门槛比较和显示文字 | `quality/gates.py` | `js/quality/gates.js` | `tests/fixtures/gate_cases.json` |
| 订单是否接收 | `quality/verdict.py` | `js/quality/verdict.js` | `tests/fixtures/delivery_cases.json` |

用例文件由 `python tests/make_fixtures.py` 生成。

## 门槛版本

门槛版本由手写的版本号和内容哈希组成，例如 `1.1.0+fa36fa6d`。每批样本、每条复验记录都带着当时的版本。

- 改了任何门槛，哈希就会变。旧版本下的复验记录不再能用来解锁，`build_web.py` 也会拒绝打包旧批次。
- 只改说明文字，哈希不变。

## 常见的扩展

**加一个指标**

1. 在 `quality/metrics.py` 里写计算函数，算不出时返回 `None`，不要返回 0。
2. 在 `pilot_batch.py` 的 `measure_take()` 里调用它。
3. 在 `configs/quality_gates.json` 里写门槛、算法、业务含义和依据。
4. 在 `gate_evidence.py` 的 `CLAIMS` 里写明哪些录制应该达标，哪些应该不达标。
5. 如果它能直接指向某个子系统，在 `attribution.py` 的 `DIRECT_RULES` 里加一行。
6. 运行 `python scripts/run_all.py evidence pilot web docs`，再跑测试。

**加一个客户订单**：在 `configs/delivery_orders.json` 里加一项，运行 `python scripts/run_all.py pilot web docs`。

**加一个任务**：在 `mjcf_builder.py` 里建场景，在 `sim_collect.py` 里写路径点和成功条件，在 `batches.py` 的 `TASKS` 里登记，再在 `build_web.py` 的 `_physics_scenes()` 里加上网页要画的目标物。

**加一种相机**：在 `configs/capture_designer.json` 的 `camera_types` 里加一项，写明装在哪里（固定、头部、左右手腕、夹爪）、视场角、分辨率和单价，再运行 `python scripts/run_all.py web`。

**加一个采集场景**：在 `web/js/task/scene_library.js` 里写场地、家具、物体、任务步骤和三个候选机位。只用方盒和圆柱，画面和射线会自动保持一致。然后运行 `python scripts/run_all.py capture docs`，再跑测试：任务有没有警告、脚会不会打滑、人会不会穿进家具，都会自动检查。

**加一项录制检查**：在 `configs/recording_checks.json` 里写门槛、算法和用途，在 `web/js/recording/checks.js` 里写计算。算不出来时返回原因，不要返回 0。视频、末端位姿和夹爪的检查，如果不达标算不合格，还要在同一个文件的 `problems` 里归到一个问题，订单才能选择接受，测试会检查。然后运行 `python scripts/run_all.py web docs`。

**加一种数据模态**：在 `web/js/dataset/model.js` 的 `MODALITIES` 末尾和 `sample_ledger.py` 的同名列表末尾各加一项，顺序必须一致，测试会检查。

**改订单规则或示例价格**：改 `configs/dataset_rules.json`，运行 `python scripts/run_all.py ledger orders web docs`。

## 有意的取舍

- 方案设计用射线而不是渲染画面来算可见率。射线能说出是谁挡的，不依赖显卡，在 Node.js 里也能测。渲染画面只用来复核。

- 导入的文件只在浏览器里读取，不上传。代价是浏览器放不了的视频编码就不能播放。
- 数据集的挑选用贪心加理论上限，不用求解器。1,894 条录制、三个订单约 0.1 秒算完，改一个数字马上看到结果，而且知道离最好的结果差多少。
- Excel 用自己写的小解析器读取，没有引入第三方库。只支持 .xlsx，不执行公式，读的是文件里存好的结果。
- 工单状态、人工复核、任务、标注和订单都只存在浏览器本地，没有服务器，也不能多人协作。
- 物理轨迹以每秒 20 帧、0.1 mm 精度打包给网页，用来回看足够，不能拿来重新计算指标。
- 网页的运动学预览不模拟倾倒、摩擦和惯性。
