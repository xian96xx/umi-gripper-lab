# 路线图

目标：把一套 UMI 手持夹爪仿真，逐步做成具身智能数据采集的方案设计、仿真实验和数据质量验证平台。

原则：一次只做能从头走到尾的一段流程。没有数据逻辑支撑的页面不做。

## 六个模块

| 编号 | 模块 | 解决什么 | 现在有什么 | 状态 |
|---|---|---|---|---|
| 01 | Task Studio | 任务怎么设计，任务库缺什么 | 只有 5 个写在代码里的任务和 3 个场景 | 未开始，V3.0 |
| 02 | Capture Designer | 机位怎么摆，会不会被挡 | 三个场景、动态人体、可调机位、遮挡和覆盖率计算、方案对比、导出 | V2.0 可用 |
| 03 | Simulation Lab | 动作能不能复现，设备准不准 | 运动学预览、MuJoCo 物理验证、标定实验、故障注入 | V1.1 可用 |
| 04 | Data Viewer | 多路数据对着时间轴一起看 | 能回放仿真轨迹和夹爪读数，不能导入外部数据 | 未开始，V3.0 |
| 05 | Quality Center | 数据合不合格，问题出在哪 | 指标、四项判断、归因、工单复验、人工复核、导出 | V1.1 可用 |
| 06 | Dataset Builder | 按客户要求凑出合格数据集 | 能按三个示例订单算可交付时长 | 只有雏形，V3.0 |

模块之间的关系：

```text
01 任务 ──► 02 机位方案 ──► 03 仿真验证 ──► 现场采集 ──► 04 回放 ──► 05 质检 ──► 06 数据集和验收
   ▲                                                                   │            │
   └────────────── 任务设计问题 ◄───────────────────────────────────────┘            │
   └────────────── 缺口和补采 ◄──────────────────────────────────────────────────────┘
```

## V1.1 基础修复

已完成，还没有合并到 `master`。内容见 [CHANGELOG](CHANGELOG.md)。

## V2.0 采集方案设计

已完成，在分支 `feat/v2.0-capture-designer`，还没有合并到 `master`。规则、实测结果和限制见 [模块说明](docs/modules/capture-designer.md)。

做完之后还想补的，按价值排：

1. **和一个真实场地对照。** 量一间屋子，按同样的机位拍一段，比较看得见的部位和仿真是否一致。没有这一步，可见率只能当作相对比较。
2. 镜头畸变。鱼眼相机的边缘视野和针孔模型差得多。
3. 多个采集员同时在场的互相遮挡。
4. 从平面图或 CSV 导入场地尺寸，不用手工摆家具。

从 V1.1 留下、还没有做的：

- 双手任务接入 MuJoCo 物理验证。双手轨迹已经在 `outputs/bimanual_sessions.json` 里，页面还没有用。
- 归因规则目前假设一个样本只在一台设备、由一个人采。多设备协同采集时要扩展。

## V3.0 真实数据导入、任务库和数据集

### 04 Data Viewer 多模态数据回放

从本地导入：Ego 视频、Exo 视频、左右 Wrist 视频、IMU CSV、夹爪状态 CSV、相机位姿、末端位姿、标定 JSON、任务标注 JSON。

共用一条时间轴，支持：

- 多路同步播放、逐帧查看、视频和 3D 轨迹联动
- 时间偏移校正、数据缺失检测
- 标注动作阶段，标记异常时刻，标注失败和恢复事件
- 导出数据质量报告

之后再支持 MCAP、HDF5、Parquet 和 LeRobot 格式。

### 01 Task Studio 任务资产库

从 CSV、Excel、JSON 导入任务清单。每个任务至少有这些字段：

| 类别 | 字段 |
|---|---|
| 基本信息 | Task ID、Domain、Scene、Subscene、Task Name、Task Description |
| 动作 | Subtask Sequence、Action Sequence、Skill Tags、Capture Type、Difficulty |
| 物体 | Object Category、Object Physical Properties |
| 判定 | Initial State、Expected State Change、Success Criteria、Failure Modes、Recovery Behavior |
| 生产 | Device Compatibility、Estimated Duration、Collected Episodes、Qualified Episodes、Target Volume、Coverage Gap |

支持多条件筛选、动作序列相似度、任务和物体覆盖、难度分布、物理交互类型分布、重复任务检测、采集优先级配置。

### 06 Dataset Builder 数据集构建和商业验收

对象：Project、Order、Scene、Task、Episode、SensorStream、Annotation、QualityReport、Dataset、Delivery。

客户可以自定义：目标合格时长，行业场景配额，单一场景、技能、采集人员、地点的上限，必需的数据模态，技术质量要求，任务成功或失败要求，授权条件，结算规则。

自动计算：Raw Hours、Processed Hours、Qualified Hours、Accepted Hours、数据缺口、需要补采的任务、单位合格数据成本、预计结算金额、数据复用情况。

所有金额、阈值和配额都来自可配置的规则。示例只用虚构的客户、成本和需求。

### 开始 V3.0 之前要先定的事

- 用哪一份公开数据做第一份真实样本。要先核对许可证是否允许公开展示。
- 浏览器直接读视频和 HDF5 的体积上限。超过上限就需要一个本地服务，不再是双击就能打开的静态网页。

## 每个版本的完成标准

1. 有一条能从头演示到尾的流程，数据来自真实计算。
2. 新增的指标都写明算法、业务含义和依据。
3. Python 和 JavaScript 测试全部通过。
4. README、CHANGELOG 和对应模块的说明已经更新。
5. 由项目负责人确认后，才合并到 `master` 并发布。
