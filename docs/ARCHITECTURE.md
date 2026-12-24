# 架构说明

Python 负责物理仿真、测量和判断，把结果写成 JSON。网页是静态的，读这些结果，另外在浏览器里跑三样东西：运动学预览、机位方案的计算、工单流程。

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
| `pilot_batch.py` | 把上面这些串起来，生成两批样本 |
| `gate_evidence.py` | 门槛依据实验 |
| `calibration.py`、`sim_collect.py`、`sim_replay.py`、`bimanual_sim.py` | 1.0 版的标定、采集、重放和双手实验，保留 |
| `paths.py` | 找到仓库根目录，在相对路径和绝对路径之间转换 |

## 网页部分

网页用普通脚本而不是 ES 模块，因为浏览器不允许双击打开的页面加载模块。所有模块挂在 `window.EDL` 下，其中不依赖页面的部分也能被 Node.js 直接加载和测试。

| 目录 | 职责 |
|---|---|
| `js/core/` | 文字格式、来源标签、导出 |
| `js/camera/` | 传感器时钟模型；方案设计的相机模型、可见率、方案对比、推荐和导出 |
| `js/task/` | 方案设计的场景、人体骨架、动作生成、找路和项目文件 |
| `js/simulation/` | 状态机、运动学规则、演示动作、物理轨迹解码 |
| `js/quality/` | 门槛比较、抖动、订单判断、工单规则、本地存储 |
| `js/viewer/` | 三维场景、夹爪、人物、曲线，方案设计的画面和像素复核。整个页面共用一个 WebGL 上下文 |
| `js/views/` | 五个页面和工单面板 |
| `app.js` | 页面切换、主题、每帧刷新 |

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

## 有意的取舍

- 方案设计用射线而不是渲染画面来算可见率。射线能说出是谁挡的，不依赖显卡，在 Node.js 里也能测。渲染画面只用来复核。

- 工单状态和人工复核只存在浏览器本地，没有服务器，也不能多人协作。
- 物理轨迹以每秒 20 帧、0.1 mm 精度打包给网页，用来回看足够，不能拿来重新计算指标。
- 网页的运动学预览不模拟倾倒、摩擦和惯性。
