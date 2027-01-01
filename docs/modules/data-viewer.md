# 数据回放模块

对应页面：数据回放。

## 解决什么问题

现场交上来的一条录制有十几个文件：几路视频、IMU、夹爪读数、位姿、标定。单独打开每个文件都正常，合在一起却可能对不上：某一路慢了 0.1 秒，中间丢了几帧，或者标定文件是另一台设备的。

这个模块把它们放到同一条时间轴上，自动查出对不上和缺失的地方，再由人标注动作和失败，最后把这条录制加入数据集。

## 给谁用

| 用户 | 用来做什么 |
|---|---|
| 数据质检人员 | 找缺口、时差和标定问题，标注动作阶段、失败和恢复，导出质量报告 |
| 算法工程师 | 确认一条录制能不能用于训练，导出对齐后的数据 |
| 采集供应商 | 看报告里哪一路没通过，决定重采还是补传 |

## 能做什么

- 导入 Ego、Exo、左右腕视频，IMU、夹爪状态、末端位姿、相机位姿的 CSV，标定和标注的 JSON。可以一次选中全部文件，也可以把整个文件夹拖进页面。文件不在一起时，先打开一部分，再点“补充文件”。文件只在本机读取，不上传。
- 多路视频同步播放，逐帧查看，和三维轨迹联动。
- 把记录到的手的位置投影到每路画面上。点没有贴着指尖，说明时间或标定有问题。
- 自动估算各路时差并给出误差范围。可以采用估算值，也可以手动填写。
- 14 项检查，每个问题都能点击跳到对应时刻。
- “要复核”的项目，人看过之后可以写明理由并确认，这路数据就能用来交付。页面和报告写“人工确认”，不写“通过”，随时可以撤销。
- 标注动作阶段，标记失败、恢复和异常事件，可以撤销。
- 导出质量报告（HTML、JSON、CSV）、标注和对齐后的数据。

## 文件格式

| 内容 | 格式 | 需要的列 |
|---|---|---|
| 视频 | MP4、MOV、WebM、MKV。只有 MP4 和 MOV 能读出每一帧的时间 | 文件名里带 ego、exo、left wrist 或 right wrist |
| IMU | CSV | 时间，加速度 `ax`、`ay`、`az`（m/s² 或 g），角速度 `gx`、`gy`、`gz`（rad/s 或度每秒） |
| 夹爪 | CSV | 时间，`jaw_deg` 或 `opening_mm` |
| 末端位姿、相机位姿 | CSV | 时间，位置 `x`、`y`、`z`，四元数 `qx`、`qy`、`qz`、`qw` 或旋转向量 `rx`、`ry`、`rz` |
| 标定 | JSON | 每台相机的内参、畸变和安装位置。鱼眼镜头要把 `distortion_model` 写成 `fisheye`，畸变是 OpenCV 鱼眼模型的四个系数 |
| 标注 | JSON | 阶段、事件、任务结果 |
| 清单 | `manifest.json`，可以没有 | 写明每个文件是什么、用哪个时钟、数据来源和授权 |

列名大小写不限，也认常见的别名。左右手可以各占一行，也可以各占一组列。时间可以是秒、毫秒、微秒或纳秒，单位写在列名里最可靠。凡是猜测或换算过的地方，都会列在“信息”里让人核对。

清单里 `clock` 写得一样的文件，按同一个时钟处理，视频的第一帧就是这个时钟的 0 秒。时钟的名字只是声明，页面仍然会用动作核对。

示例录制 `outputs/samples/REC-DEMO-01/` 就是一份完整的样板。

MCAP、HDF5、Parquet 和 LeRobot 格式还不能导入。

## 怎么算

**时间轴。** 以末端位姿的时钟为准，没有位姿时依次用夹爪、IMU、Ego 视频。每路数据保留自己的时间戳，只记一个时差，导出时才换算。时差只对当时的参考时钟有效：补充文件后参考换了，之前的校正会清空，并提示重新核对。

**估算时差。** 比较两路信号里的同一个动作：IMU 用陀螺仪读数对手的转动速度，视频用画面变化的快慢对手的移动、转动和开合。把其中一路逐步平移，找到最吻合的位置。头戴相机自己也在动，要有同一时钟的头部位姿才估算。

**误差范围。** 把录制分成 6 段，轮流去掉一段重新估算，看结果变化多大。最少按视频 ±8 ms、IMU ±2 ms 算，这是在真实录制上测到的最大误差。误差超过 ± 15 ms 的不会自动采用，要由人看画面确认。

**视频帧。** 直接读 MP4 文件里的帧时间表，不靠帧率推算，所以能准确知道少了哪几帧。

**能不能用。** 至少要有一路能用的视频。末端位姿和夹爪只要录了，任何一路不合格，整条录制就不合格。其他数据不合格时，只是这种数据不能用，需要它的订单不收，别的订单还可以收。没有录的数据会列出来，同样由订单的必需模态决定收不收。客户能接受的问题可以在订单里勾选，见 [可以接受的问题](dataset-builder.md#怎么算)。

**人工确认。** 能确认的只有“要复核”的项目：没有内参或标定的分辨率不对，画面偏暗，采样间隔抖动，夹爪只有毫米读数而且开口小。

- 要填确认人和理由，时间自动记下。原来的数值和要求照常显示。
- “不通过”和“没有核对”的不能这样放行。时差例外，照旧在“对时”里勾选确认：没有核对的、算出来不达标的都能勾，报告里保留系统原来的结果。
- 确认只对当时的数值和要求有效，有一个变了就要重新确认。
- 补充文件后确认保留。参考时钟换了，或者这一路的文件换了，就清空，和时差的校正值一样。
- 加入数据集时，只剩人工确认项目的数据算能用，确认人、时间和理由写进导出的质检报告。
- 订单要求相机标定时，标定这一项只有人工确认的视频仍然不收。

14 项检查的门槛、算法和用途见 [指标说明](../METRICS.md#录制检查指标)，规则在 `configs/recording_checks.json`。

## 示例录制的核对结果

示例录制由 MuJoCo 仿真生成（Synthetic）：双手把水瓶放进收纳盒，中途掉落一次，重新抓起后放好。生成时故意放进了四个问题，答案单独存放，导入时看不到。

| 放进去的问题 | 页面查出的结果 |
|---|---|
| 右腕视频的时钟晚 120 ms | 估算晚 116 ± 10 ms |
| 两个 IMU 的时钟早 45 ms | 估算早 45 ± 2 ms 和早 44 ± 3 ms |
| Exo 视频丢了 6.00 ～ 6.45 秒 | 5.97 秒起缺 500 ms，覆盖率 95.6% |
| 右手 IMU 丢了 7.60 ～ 7.90 秒 | 7.55 秒起缺 305 ms，覆盖率 97.2% |

缺口从最后一个收到的采样算起，所以比实际丢掉的略长。右手 IMU 的时刻还包含没有校正的 45 ms 时差。

Ego 视频的估算误差是 ± 45 ms，因为相机自己也在动，画面变化不只来自手。系统不会采用这个结果，要求人看画面确认。

## 真实录制的核对结果

用两条公开的真实录制（Measured）核对了估算时差和 14 项检查。来源、作者、许可证和用到的文件见 [许可证清单](../LICENSES.md)。数据没有放进仓库。

| | 第一条：拧开瓶盖 | 第二条：零件装袋和装箱 |
|---|---|---|
| 发布者 | DecisionFacts | starpilot-ai |
| 时长 | 49.1 秒 | 一次连续拍摄 96.6 秒，数据集分成两段：装袋 76.8 秒，装箱 19.7 秒 |
| 视频 | 左右腕，鱼眼，60 帧/秒 | 头戴（Ego）和左右腕，30 帧/秒 |
| 末端位姿 | 只有左手。由腕部画面和 IMU 算出（SLAM） | 双手。由头戴画面里的标记块算出，朝向还用了陀螺仪 |
| IMU | 每秒 199 次 | 每帧一个平均值，每秒 30 个 |

**样本只有两条，不能代表别的设备和镜头。** 两条的位姿都是从视频算出来的，没有一条用外部定位设备。第二条里，手和头的位姿都来自同一台头戴相机，所以 Ego 视频的结果偏乐观。

两条都用脚本驱动 Edge 159 测过，打开的是本地的 `web/index.html`，和双击一样是 `file://` 地址。都能正常播放，第二条两段的 168 项检查结论和复测脚本完全一致。

### 第二条回答的三个问题

1. **误差范围够不够大？** 视频原来的 ±6 ms 不够，最多差 7.6 ms，已改成 ±8 ms。IMU 的 ±2 ms 没有验证：第二条没有 300 Hz 的原始数据，左手的真实时差自己就有 ±3 到 ±6 ms 的不确定。
2. **画面卡住的门槛会不会误报？** 没有误报。六段视频共 8,697 帧，变化低于门槛的只有 15 帧，连起来最长 0.07 秒。
3. **Ego 和 Exo 视频对得准吗？** Ego 有头部位姿时，两段分别差 4.3 和 7.6 ms。没有头部位姿时会算错：真实时差是 0，算出来是 +35 ± 13 ms，系统还当成有把握。原因是头跟着手动，本来就慢 60 ms 以上。现在没有同一时钟的头部位姿就不给数字，要求看画面手动对时。Exo 没有测，两条录制都没有固定机位。

### 时差：估算值和真实值

真实时差都用两种办法各测一次。正数表示这一路的时间戳偏晚。

第一条：

| 数据 | 页面估算 | 真实时差，第一种办法 | 真实时差，第二种办法 | 最多相差 |
|---|---|---|---|---|
| 左腕视频 | +3.2 ± 8.0 ms | 0 ms。位姿就是从这些画面算出来的，每帧用同一个时间 | +1.3 ± 1.0 ms。桌上有一张不动的标签，按位姿投影到画面，和拍到的位置比 | 3.2 ms |
| 左手 IMU | +1.0 ± 2.0 ms | +0.9 ms。陀螺仪和位姿的三个转动方向对比，分成 6 段在 −0.2 到 +1.4 ms 之间 | +2.3 ms。陀螺仪和相机自己给每帧记下的朝向对比 | 1.3 ms |

第二条：

| 数据 | 段 | 页面估算 | 真实时差，第一种办法 | 真实时差，第二种办法 | 最多相差 |
|---|---|---|---|---|---|
| Ego 视频 | 装袋 | +4.5 ± 8.0 ms | +0.2 ± 0.2 ms | +0.4 ± 0.8 ms | 4.3 ms |
| Ego 视频 | 装箱 | +7.5 ± 8.0 ms | −0.1 ± 0.5 ms | +1.3 ± 1.4 ms | 7.6 ms |
| 左腕视频 | 装袋 | +5.6 ± 8.0 ms | −1.2 ± 1.3 ms | +1.7 ± 2.8 ms | 6.8 ms |
| 左腕视频 | 装箱 | −0.9 ± 8.0 ms | −3.5 ± 2.4 ms | −6.8 ± 6.0 ms | 5.9 ms |
| 右腕视频 | 装袋 | −0.8 ± 8.0 ms | −6.1 ± 0.4 ms | −6.6 ± 1.6 ms | 5.8 ms |
| 右腕视频 | 装箱 | +0.4 ± 8.0 ms | −6.0 ± 0.8 ms | −7.1 ± 1.0 ms | 7.5 ms |
| 左手 IMU | 装袋 | +1.5 ± 2.0 ms | +5.5 ± 2.8 ms | +2.2 ± 1.1 ms，不独立 | 4.0 ms |
| 左手 IMU | 装箱 | −2.0 ± 2.0 ms | −3.4 ± 5.9 ms | −0.5 ± 1.9 ms，不独立 | 1.5 ms |
| 右手 IMU | 装袋 | −2.6 ± 2.0 ms | −2.9 ± 1.6 ms | −2.3 ± 0.1 ms，不独立 | 0.3 ms |
| 右手 IMU | 装箱 | −3.1 ± 2.0 ms | −3.5 ± 0.5 ms | −2.1 ± 0.6 ms，不独立 | 1.0 ms |

第二条的真实时差是这样测的，± 是两倍标准误：

- Ego 视频：一是把标记块的角点按手的位姿投影到画面，和拍到的位置比；二是看背景的转动，和头部位姿比。
- 腕部视频：一是看背景的转动，和手的朝向比；二是用 IMU 搭桥，陀螺仪对画面，加速度计对手的位置。
- IMU：一是加速度计和手的位置比；二是陀螺仪和手的朝向比。朝向里已经融合了陀螺仪，所以第二种不是独立的证据。

再把每一路人为平移已知的毫秒数。第一条的误差都按 0 ms 算，因为两路数据出自同一台相机：

| 人为平移（ms） | −300 | −120 | −45 | −20 | +20 | +45 | +120 | +300 |
|---|---|---|---|---|---|---|---|---|
| 视频估算 | −296.8 | −116.8 | −41.8 | −16.8 | +23.2 | +48.2 | +123.2 | +303.2 |
| IMU 估算 | −299.0 | −119.0 | −44.0 | −19.0 | +21.0 | +46.0 | +121.0 | +301.0 |

第二条的十路数据各平移八档，80 次也全部找了回来。每一档的误差都一样大，因为平移不会改变数据本身。它只说明平移能找准，不能多算样本。换不同的片段才看得出误差的变化：

| 只用其中一段，相邻两段重叠一半 | 录制 | 段数 | 系统有把握的 | 有把握的误差（中位 / 最大） | 误差没有超出误差范围的 |
|---|---|---|---|---|---|
| 视频，10 秒 | 第一条 | 8 | 8 | 2.4 / 5.8 ms | 8 |
| 视频，10 秒 | 第二条 | 48 | 32 | 5.3 / 15.3 ms | 43 |
| 视频，20 秒 | 第一条 | 3 | 3 | 4.4 / 5.2 ms | 3 |
| 视频，20 秒 | 第二条 | 18 | 17 | 5.8 / 14.3 ms | 12 |
| IMU，10 秒 | 第一条 | 8 | 8 | 1.3 / 1.8 ms | 8 |
| IMU，20 秒 | 第一条 | 3 | 3 | 1.1 / 1.1 ms | 3 |

门槛是 ±15 ms。系统有把握的 60 段视频里，59 段的误差在门槛以内，1 段是 15.3 ms。时差超过 600 ms 时找不到，页面会写明，不给数字。

**视频的估算普遍偏晚。** 两条录制的七路视频全部偏晚 3 到 8 ms。和压缩无关，原始视频和三种画质的 H.264 只差 0.4 ms。误差范围靠比较不同的片段得出，每一段都有的偏差看不出来，所以要另外设下限，短片段的误差范围也偏窄。

### 检查：误报和漏报

- 第一条没有误报。右手没有位姿，页面会写明。
- 第二条的两段各报出 9 项，逐项核对后数值都属实：两台腕部相机没有内参；两只夹爪的开合读数有缺口，左手的覆盖率也不够；两个 IMU 每秒只有 30 个采样；两只夹爪的行程不到 8 度。最后一项原来判为不合格，其实夹爪是好的，只是开口小，这是误报，已经改成要求复核。
- 在 Edge 里对第二条的装袋那段试过人工确认（2026-12-28）：确认两台腕部相机没有内参以后，这两路视频变成能用；两只夹爪的行程也确认了，但读数有缺口，仍然不能用。
- 每次只放进一处问题，明显超过门槛的应该报，没超过的不应该报。
  - 第一条 34 处，33 处判断正确。剩下 1 处是写着同一时钟、实际差了 5 秒的 IMU，页面写“没有核对”，要人处理。
  - 第二条每段 34 处，其中 2 处本来就不达标，不计入。装袋 32 处里 31 处正确，1 处留给人。装箱 30 处正确，1 处留给人，1 处漏报：位姿每秒只有 30 个，定位跳 10 cm 算出来是 2.96 m/s，刚好低于 3 m/s 的门槛。
- 让画面停住 0.8 秒或 2 秒再重新编码。第一条做了 29 个文件，查出 26 个，漏掉的 3 个码率都只有 0.4 Mbit/s，停住的画面被切成了不到 0.5 秒的小段。第二条做了 24 个，包括 0.4 Mbit/s 和 AV1，全部查出。
- 在第一条的整条录制里让画面停住 0.8 秒，页面报出 0.78 秒，时刻也对。

### 查出来并修好的问题

这些问题在仿真录制上都看不出来。前 8 个来自第一条，后 2 个来自第二条：

| 问题 | 原来的结果 | 现在 |
|---|---|---|
| 卡住的画面重新编码后，每帧仍有细微变化 | 要求完全相同，12 个测试文件全部漏掉 | 和停住的第一帧比，看有没有明显变化 |
| 手停着不动，画面自然也不动 | 右腕视频被判为不能用 | 看这只手自己的位姿和陀螺仪，手没动就不算卡住 |
| 位姿晚 3 秒才开始，视频从头就有 | 视频整体错开 3 秒，检查全部通过 | 视频按自己的第一帧算起，并提示多出的时长 |
| 文件写着同一时钟，其实对不上 | 完全相信，不核对 | 照样用动作核对，对不上就报 |
| 一只手没有位姿 | 没有提示，还能当成有位姿的数据交付 | 写明缺哪只手，加入数据集时不算有位姿 |
| 右腕没有位姿可比 | 拿左手的动作去对右腕的画面 | 写明缺少参考，不给数字 |
| 相机常见的 29.97 帧/秒，30 帧/秒里丢 2 帧正好缺 100 ms | 差在小数上，被判不合格 | 按显示的位数和门槛比 |
| 鱼眼镜头的标定 | 按普通镜头算，投影位置会错 | 支持 OpenCV 的鱼眼模型 |
| 头戴视频没有头部位姿 | 拿手的动作去对头的画面，真实时差 0 算成 +35 ± 13 ms，还当成有把握 | 没有同一时钟的头部位姿就不给数字，要求手动对时 |
| 夹爪只有毫米读数，开口只变化 4 到 10 mm | 按本项目的夹爪换算成 2 到 5 度，判为不合格 | 写明变化了多少毫米，只要求复核 |

**相机自带的时间码不能用来对齐两台设备。** 第一条录制里，按时间码算，右边的相机早开 5.15 秒；用两台相机都录到的声音来对，只早 0.09 秒。时间码错了大约 5 秒。转换脚本现在优先用声音对齐，听不出共同声音时才用时间码，并且不把两台设备写成同一时钟。

### 转换和复测

转换脚本有两个，`about.json` 写数据来源和许可证。

UMI 和 TRUMI 流程生成的文件夹，`--left`、`--right` 各填一条演示的文件夹。真正转换过的只有上面第一条 TRUMI 录制，UMI 原版格式只用自己做的测试文件试过：

```powershell
python scripts/convert_umi_recording.py <输出文件夹> --left <左手演示> --right <右手演示> --gripper <gripper_range.json> --map <tx_slam_tag.json> --about <about.json>
```

头戴相机加两只手持夹爪的 LeRobot v3 数据集，列名要和 starpilot-ai 的一样。数据集没有写哪只夹爪在哪只手，要先看画面，再填 `--left` 和 `--right`。读 Parquet 需要 pyarrow，它在开发依赖里：

```powershell
python scripts/convert_mobile_umi_recording.py <输出文件夹> --source <数据集文件夹> --episode 1 --left B --right A --about <about.json> --calibration <calibration.json>
```

生成的文件夹能直接拖进页面。下面两条重算上面的平移、分段和 34 处问题。它们用 Python 解码视频，估算结果和浏览器差不到 0.1 ms：

```powershell
python scripts/convert_umi_recording.py <输出文件夹> --motion
node scripts/check_recording.js <输出文件夹>
```

真实时差不是 0 时，把测到的值写进 `<输出文件夹>.truth.json`，例如 `{"offsets_ms": {"right_wrist": -6.1}}`，脚本会用它来算误差。

## 测试用例

| 编号 | 场景 | 预期 | 自动测试 |
|---|---|---|---|
| DV-01 | 导入完整的示例录制 | 14 路数据全部认出，没有猜测 | `the sample imports completely and without a guess` |
| DV-02 | 没有清单文件 | 猜测的时钟标出来，认不出的名字不当成相机 | `without a manifest: assumed clocks are marked, and the name is not a camera` |
| DV-03 | 每只手一组列，单位是纳秒、毫米、g、度每秒 | 换算成统一单位，并写明换算过 | `one column per hand, nanoseconds, millimetres, g and degrees per second` |
| DV-04 | 时间戳倒退、空值、不认识的文件 | 计数并列出，不隐藏 | `clock steps back, empty cells and unknown files are counted, not hidden` |
| DV-05 | Exo 视频少了半秒 | 从帧时间表读出缺口 | `frame table of an MP4: every frame, and the half second that Exo lost` |
| DV-06 | 视频文件没传完 | 只保留数据完整的帧 | `a video that was cut off keeps only the frames whose data is there` |
| DV-07 | 已知时差的录制 | 每路估算都落在自己的误差范围内 | `sample: every estimate is within its own margin of the offset that was put in` |
| DV-08 | 两路信号没有共同动作 | 写明原因，不给数字 | `signals that have nothing in common give a reason instead of a number` |
| DV-09 | 对示例录制做全部检查 | 恰好查出放进去的问题，没有误报 | `sample: the checks find exactly what was put in` |
| DV-10 | 校正时差并人工确认 | 时差问题消失 | `corrected offsets clear the sync findings, a person clears the unsure one` |
| DV-11 | 夹爪读数不动、数值读不出 | 不合格；读不出的不算通过 | `a missing kind of data is listed, a dead gripper fails, an unreadable value is not a pass` |
| DV-12 | 手在动，画面不动 | 判为画面卡住 | `a picture that stands still counts only while a hand moves; damaged stretches count as missing` |
| DV-13 | 手的位置投影到画面 | 落在相机应该看到的地方 | `the recorded hand lands on the picture where the camera says it is` |
| DV-14 | 标注、切分、拖动边界 | 不出现空隙和重叠，可以撤销 | `labels: marking, splitting, moving edges never leaves holes or overlaps, and never changes the old state` |
| DV-15 | 标注自相矛盾 | 提示矛盾，算出恢复用时 | `labels: recovery time, and labels that contradict each other` |
| DV-16 | 导出报告 | 和页面上的检查结果一致 | `report: page, table and aligned data say the same as the checks` |
| DV-17 | 加入数据集 | 有一路不合格的数据类型不能用来交付 | `a checked recording becomes an episode; a modality with one bad stream is not offered` |
| DV-18 | 分几次补充文件，中途参考时钟改变 | 标注保留；参考没变时校正也保留，变了就清空并提示 | `corrections stay when files are added, but never against another reference clock` |
| DV-19 | 某种数据完全没有 | 曲线写明没有数据，不画出错误的刻度 | `a curve without a single number has no scale, a flat one still has a height` |
| DV-20 | 重新生成示例录制 | 和仓库里的一致 | `test_a_new_run_gives_the_stored_result` |
| DV-21 | 位姿比同一时钟的视频晚 3 秒开始 | 画面不错位，并提示多出的时长 | `a pose that starts late does not move the video that runs on the same clock` |
| DV-22 | 文件写着同一时钟，实际差 120 ms 或 5 秒 | 差 120 ms 不合格，差 5 秒写“没有核对” | `files that say they share a clock are checked all the same` |
| DV-23 | 只有一只手有位姿 | 写明缺哪只手，不拿另一只手来对时，加入数据集时不算有位姿 | `a hand without a pose is named, and the other hand does not stand in for it` |
| DV-24 | 29.97 帧/秒，30 帧/秒里丢 2 帧 | 通过 | `limits are judged as the numbers are shown: 29.97 Hz is 30, two frames lost at that rate are 100 ms` |
| DV-25 | 卡住的画面每个关键帧都有细微变化 | 认出是卡住；缓慢移动不算 | `a frozen picture is found although every key frame changes it a little; creeping is not frozen` |
| DV-26 | 画面不动，手也没动 | 通过；没有位姿时看陀螺仪，都没有就写“没有核对” | `a wrist camera may stand still while only the other hand moves; the pose or the gyroscope of its own hand decides` |
| DV-27 | 鱼眼镜头 | 投影位置和 OpenCV 一致 | `fisheye lens: same pixels as OpenCV` |
| DV-28 | 转换 UMI 录制 | 每个采样保留原来的时间；两台相机用声音对齐；下载的文件不能执行代码 | `tests/test_convert_umi.py`，9 项 |
| DV-29 | 用已知答案复测脚本本身 | 平移找得回来，34 处问题的判断和预期一致 | `check_recording.js finds known shifts and judges every fault as expected` |
| DV-30 | 头戴视频没有同一时钟的头部位姿 | 不给数字，写“没有核对”；位置固定的相机照常估算 | `a head camera is left to a person when the pose of the head is missing: the head follows the hands later, which passes for a clock offset` |
| DV-31 | 夹爪只有毫米读数，开口变化小 | 要求复核，写明变化了多少毫米，不直接判不合格 | `an opening in mm that changes little is for a person to judge, the jaw may just be small` |
| DV-32 | 用别的办法测出了真实时差 | 复测脚本按测到的值算误差 | `check_recording.js compares with offsets that were measured by other means` |
| DV-33 | 转换头戴相机加双夹爪的数据集 | 每帧用实测的曝光时间；补出来的值不写；左右手和坐标轴对得上 | `tests/test_convert_mobile_umi.py`，4 项 |
| DV-34 | 人确认“没有内参” | 这路视频能用了；数值和要求不变，写“人工确认”，不写“通过”；撤销后回到原样 | `an accepted finding makes the stream usable, keeps its value and limit, and is not called a pass` |
| DV-35 | 不填确认人或理由；确认“不通过”和“没有核对”的项目 | 都不接受，直接改浏览器里存的记录也不行；这路数据还有别的项目不通过时，仍然不能用 | `a confirmation needs a name and a reason, and works only for what a person is asked to look at` |
| DV-36 | 确认以后数值或门槛变了 | 要重新确认，并写明原来确认的是什么 | `another value or another limit has to be accepted again` |
| DV-37 | 确认以后补充文件、换参考时钟、换掉这一路的文件 | 补充文件时保留，后两种清空，和校正值一样 | `accepted findings follow the rule of the corrections: kept when files are added, dropped with another reference clock or a replaced file` |
| DV-38 | 在“对时”里勾选确认对齐 | 写“人工确认”，不再写成误差 0 ms 的通过 | `a clock confirmed by its own tick is shown as confirmed too, with what the machine found` |
| DV-39 | 确认以后导出三种报告 | 写明谁、什么时候、为什么；没有确认过的录制，报告里不出现这一节 | `the three reports say who accepted what, when and why` |
| DV-40 | 确认以后加入数据集 | 质检报告带确认人和理由；要求相机标定的订单不收；冻结以后改了确认能看出来 | `the episode and its quality report carry the confirmation; an order that asks for calibration does not take it` |
| DV-41 | 不同的手、不同的相机出同一种问题 | 归到同一个问题名，每个会判不合格的检查都有名字；算不出来的不算在内 | `what is wrong with a stream has one name for every hand and camera, and an order can accept it by that name` |
| DV-42 | 示例录制的画面还没下载完 | 先显示轨迹、时间轴和曲线，帧时间和读整个文件一样；要看画面的地方等它到了再读 | `the frames of every video are known before its pictures arrive` |
| DV-43 | 有一路画面没下载到，或者只到了一部分 | 写明是哪一路，不拿半个文件去检查 | `what does not arrive, or only in part, is an error for whoever waits for it` |
| DV-44 | 视频还没分析 | 写“画面还没有分析”，不说浏览器解不了 | `a video that nobody has looked at yet is not one that cannot be read` |

## 已知限制

- 真实录制只核对过两条。位姿都由视频算出，用外部定位设备记录的位姿还没有试过。Exo 视频只在仿真录制上测过。
- 视频的时差估算普遍偏晚 3 到 8 ms。录制只有 10 到 20 秒时，误差范围偏窄：第二条的 66 个片段里有 11 段的真实误差超出范围。
- IMU 的 ±2 ms 只在第一条上验证过。
- 位姿每秒只有 30 个时，10 cm 的定位跳变正好在 3 m/s 的门槛上，可能漏报。
- 必须有末端位姿才能自动对时。手腕相机和 IMU 要有同一只手的位姿，头戴相机还要有头部位姿。没有时，要手动填写时差。
- 只在前后 600 ms 以内找时差。差得更多时，页面会写明找不到，不会给数字。
- 画面卡住：码率低到 0.4 Mbit/s 左右时会漏报（960×720，60 帧/秒）。
- 夹爪行程按本项目夹爪的尺寸把开口毫米数换算成角度，别的夹爪只能看个大概，所以低于门槛时只要求复核。
- 除了时差，“没有核对”的项目不能由人确认，例如读不到每帧的时间、看不出画面有没有卡住。这种数据加入数据集时不算可用。
- 确认人是自己填的名字。页面没有登录，不能证明是谁确认的。
- 页面里不能截取录制的一段，也不能用声音对齐两台设备。这两件事现在由转换脚本做。
- 视频由浏览器解码。浏览器放不了的编码，例如部分 H.265 文件，不能播放。
- 视频分段读取，不会整个读进内存，但没有在几个 GB 的长录制上测过。画面检查和对时只看前 120 秒。
- 校正、标注和人工确认存在当前浏览器里，换电脑前要先导出。能再导入的只有标注，校正和人工确认只能在质量报告里查看。
