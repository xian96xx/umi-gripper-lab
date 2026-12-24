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
- 标注动作阶段，标记失败、恢复和异常事件，可以撤销。
- 导出质量报告（HTML、JSON、CSV）、标注和对齐后的数据。

## 文件格式

| 内容 | 格式 | 需要的列 |
|---|---|---|
| 视频 | MP4、MOV、WebM、MKV。只有 MP4 和 MOV 能读出每一帧的时间 | 文件名里带 ego、exo、left wrist 或 right wrist |
| IMU | CSV | 时间，加速度 `ax`、`ay`、`az`（m/s² 或 g），角速度 `gx`、`gy`、`gz`（rad/s 或度每秒） |
| 夹爪 | CSV | 时间，`jaw_deg` 或 `opening_mm` |
| 末端位姿、相机位姿 | CSV | 时间，位置 `x`、`y`、`z`，四元数 `qx`、`qy`、`qz`、`qw` 或旋转向量 `rx`、`ry`、`rz` |
| 标定 | JSON | 每台相机的内参、畸变和安装位置 |
| 标注 | JSON | 阶段、事件、任务结果 |
| 清单 | `manifest.json`，可以没有 | 写明每个文件是什么、用哪个时钟、数据来源和授权 |

列名大小写不限，也认常见的别名。左右手可以各占一行，也可以各占一组列。时间可以是秒、毫秒、微秒或纳秒，单位写在列名里最可靠。凡是猜测或换算过的地方，都会列在“信息”里让人核对。

示例录制 `outputs/samples/REC-DEMO-01/` 就是一份完整的样板。

MCAP、HDF5、Parquet 和 LeRobot 格式还不能导入。

## 怎么算

**时间轴。** 以末端位姿的时钟为准，没有位姿时依次用夹爪、IMU、Ego 视频。每路数据保留自己的时间戳，只记一个时差，导出时才换算。时差只对当时的参考时钟有效：补充文件后参考换了，之前的校正会清空，并提示重新核对。

**估算时差。** 比较两路信号里的同一个动作：IMU 用陀螺仪读数对手的转动速度，视频用画面变化的快慢对手的移动、转动和开合。把其中一路逐步平移，找到最吻合的位置。

**误差范围。** 把录制分成 6 段，轮流去掉一段重新估算，看结果变化多大。误差超过 ± 15 ms 的不会自动采用，要由人看画面确认。

**视频帧。** 直接读 MP4 文件里的帧时间表，不靠帧率推算，所以能准确知道少了哪几帧。

**能不能用。** 至少要有一路能用的视频。末端位姿和夹爪只要录了，任何一路不合格，整条录制就不合格。其他数据不合格时，只是这种数据不能用，需要它的订单不收，别的订单还可以收。没有录的数据会列出来，同样由订单的必需模态决定收不收。

14 项检查的门槛、算法和用途见 [指标说明](../METRICS.md#录制检查指标)，规则在 `configs/recording_checks.json`。

## 示例录制的核对结果

示例录制由 MuJoCo 仿真生成（Synthetic）：双手把水瓶放进收纳盒，中途掉落一次，重新抓起后放好。生成时故意放进了四个问题，答案单独存放，导入时看不到。

| 放进去的问题 | 页面查出的结果 |
|---|---|
| 右腕视频的时钟晚 120 ms | 估算晚 116 ± 10 ms |
| 两个 IMU 的时钟早 45 ms | 估算早 45 ± 2 ms 和早 44 ms |
| Exo 视频丢了 6.00 ～ 6.45 秒 | 5.97 秒起缺 500 ms，覆盖率 95.6% |
| 右手 IMU 丢了 7.60 ～ 7.90 秒 | 7.55 秒起缺 305 ms，覆盖率 97.2% |

缺口从最后一个收到的采样算起，所以比实际丢掉的略长。右手 IMU 的时刻还包含没有校正的 45 ms 时差。

Ego 视频的估算误差是 ± 46 ms，因为相机自己也在动，画面变化不只来自手。系统不会采用这个结果，要求人看画面确认。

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

## 已知限制

- 只用仿真录制测过。真实录制有运动模糊、反光和画面抖动，估算时差的精度还没有验证。
- 必须有末端位姿才能自动对时。只有视频时，要手动填写时差。
- 视频由浏览器解码。浏览器放不了的编码，例如部分 H.265 文件，不能播放。
- 视频分段读取，不会整个读进内存，但没有在几个 GB 的长录制上测过。画面检查和对时只看前 120 秒。
- 校正和标注存在当前浏览器里，换电脑前要先导出。
