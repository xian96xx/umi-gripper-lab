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
| 标定 | JSON | 每台相机的内参、畸变和安装位置。鱼眼镜头要把 `distortion_model` 写成 `fisheye`，畸变是 OpenCV 鱼眼模型的四个系数 |
| 标注 | JSON | 阶段、事件、任务结果 |
| 清单 | `manifest.json`，可以没有 | 写明每个文件是什么、用哪个时钟、数据来源和授权 |

列名大小写不限，也认常见的别名。左右手可以各占一行，也可以各占一组列。时间可以是秒、毫秒、微秒或纳秒，单位写在列名里最可靠。凡是猜测或换算过的地方，都会列在“信息”里让人核对。

清单里 `clock` 写得一样的文件，按同一个时钟处理，视频的第一帧就是这个时钟的 0 秒。时钟的名字只是声明，页面仍然会用动作核对。

示例录制 `outputs/samples/REC-DEMO-01/` 就是一份完整的样板。

MCAP、HDF5、Parquet 和 LeRobot 格式还不能导入。

## 怎么算

**时间轴。** 以末端位姿的时钟为准，没有位姿时依次用夹爪、IMU、Ego 视频。每路数据保留自己的时间戳，只记一个时差，导出时才换算。时差只对当时的参考时钟有效：补充文件后参考换了，之前的校正会清空，并提示重新核对。

**估算时差。** 比较两路信号里的同一个动作：IMU 用陀螺仪读数对手的转动速度，视频用画面变化的快慢对手的移动、转动和开合。把其中一路逐步平移，找到最吻合的位置。

**误差范围。** 把录制分成 6 段，轮流去掉一段重新估算，看结果变化多大。最少按视频 ±6 ms、IMU ±2 ms 算，这是在真实录制上测到的误差。误差超过 ± 15 ms 的不会自动采用，要由人看画面确认。

**视频帧。** 直接读 MP4 文件里的帧时间表，不靠帧率推算，所以能准确知道少了哪几帧。

**能不能用。** 至少要有一路能用的视频。末端位姿和夹爪只要录了，任何一路不合格，整条录制就不合格。其他数据不合格时，只是这种数据不能用，需要它的订单不收，别的订单还可以收。没有录的数据会列出来，同样由订单的必需模态决定收不收。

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

用一条公开的真实录制（Measured）核对了估算时差和 14 项检查：DecisionFacts 发布的“拧开瓶盖”，CC BY 4.0。来源、作者和用到的文件见 [许可证清单](../LICENSES.md)。数据没有放进仓库。

**样本只有一条。** 49.1 秒，左右手各一个带 GoPro 的 UMI 夹爪，腕部鱼眼画面 60 帧/秒，IMU 每秒 199 次。左手的位姿由画面和 IMU 一起算出（SLAM），不是外部设备量的。右手在录制途中丢了定位，没有位姿，所以时差只在左手上核对。下面的数字在 Edge 159 里测得，不能代表别的设备和镜头。

### 时差：估算值和真实值

真实时差用两种办法各测一次。正数表示这一路的时间戳偏晚。

| 数据 | 页面估算 | 真实时差，第一种办法 | 真实时差，第二种办法 | 最多相差 |
|---|---|---|---|---|
| 左腕视频 | +3.2 ± 6.0 ms | 0 ms。位姿就是从这些画面算出来的，每帧用同一个时间 | +1.3 ± 1.0 ms。桌上有一张不动的标签，按位姿投影到画面，和拍到的位置比 | 3.2 ms |
| 左手 IMU | +1.0 ± 2.0 ms | +0.9 ms。陀螺仪和位姿的三个转动方向对比，分成 6 段在 −0.2 到 +1.4 ms 之间 | +2.3 ms。陀螺仪和相机自己给每帧记下的朝向对比 | 1.3 ms |

再把每一路人为平移已知的毫秒数，全部找了回来。下面两张表的误差都按 0 ms 算，因为两路数据出自同一台相机。

| 人为平移（ms） | −300 | −120 | −45 | −20 | +20 | +45 | +120 | +300 |
|---|---|---|---|---|---|---|---|---|
| 视频估算 | −296.8 | −116.8 | −41.8 | −16.8 | +23.2 | +48.2 | +123.2 | +303.2 |
| IMU 估算 | −299.0 | −119.0 | −44.0 | −19.0 | +21.0 | +46.0 | +121.0 | +301.0 |

八档的误差一样大，因为平移不会改变数据本身。它只说明平移能找准，不能算八个样本。换不同的片段才看得出误差的变化：

| 只用其中一段 | 段数 | 视频误差（中位 / 最大） | IMU 误差（中位 / 最大） |
|---|---|---|---|
| 10 秒，相邻两段重叠一半 | 8 | 2.4 / 5.8 ms | 1.3 / 1.8 ms |
| 20 秒，相邻两段重叠一半 | 3 | 4.4 / 5.2 ms | 1.1 / 1.1 ms |

门槛是 ±15 ms。没有出现“系统说有把握，实际却错了”的情况。时差超过 600 ms 时找不到，页面会写明，不给数字。

误差范围原来给得偏窄：11 段视频里有 3 段，真实误差比系统给的范围大；IMU 的范围最窄到 ±0.2 ms，比真实值本身的不确定还小。现在设了下限，视频 ±6 ms，IMU ±2 ms。这两个数取自同一条录制，还要用别的录制再核对。

### 检查：误报和漏报

- 两种导入方式（只有左手、双手一起）都没有误报。右手没有位姿，页面会写明。
- 每次只放进一处问题，明显超过门槛的应该报，没超过的不应该报。34 处里 33 处判断正确。剩下 1 处是写着同一时钟、实际差了 5 秒的 IMU，页面写“没有核对”，要人处理。
- 让画面停住 0.8 秒或 2 秒再重新编码，用 H.264 的软件和硬件编码器、不同码率做了 29 个文件，查出 26 个。漏掉的 3 个码率都只有 0.4 Mbit/s，停住的画面被切成了不到 0.5 秒的小段。
- 整条录制里让画面停住 0.8 秒，页面报出 0.78 秒，时刻也对。

### 查出来并修好的问题

这些问题在仿真录制上都看不出来：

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

**相机自带的时间码不能用来对齐两台设备。** 这条录制里，按时间码算，右边的相机早开 5.15 秒；用两台相机都录到的声音来对，只早 0.09 秒。时间码错了大约 5 秒。转换脚本现在优先用声音对齐，听不出共同声音时才用时间码，并且不把两台设备写成同一时钟。

### 转换和复测

转换脚本支持 UMI 和 TRUMI 流程生成的文件夹。真正转换过的只有上面这条 TRUMI 录制，UMI 原版格式只用自己做的测试文件试过。`--left`、`--right` 填一条演示的文件夹，`about.json` 写数据来源和许可证。

```powershell
python scripts/convert_umi_recording.py <输出文件夹> --left <左手演示> --right <右手演示> --gripper <gripper_range.json> --map <tx_slam_tag.json> --about <about.json>
python scripts/convert_umi_recording.py <输出文件夹> --motion
node scripts/check_recording.js <输出文件夹>
```

第一条生成能直接拖进页面的文件夹。后两条重算上面的平移、分段和 34 处问题。它们用 Python 解码视频，估算结果和浏览器差不到 0.1 ms。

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

## 已知限制

- 真实录制只核对过一条，只有一只手、一种设备和一种镜头。位姿来自同一段视频，用外部定位设备记录的位姿还没有试过。Ego 和 Exo 视频只在仿真录制上测过。
- 必须有末端位姿才能自动对时，手腕相机和 IMU 还必须是同一只手的位姿。没有时，要手动填写时差。
- 只在前后 600 ms 以内找时差。差得更多时，页面会写明找不到，不会给数字。
- 画面卡住：码率低到 0.4 Mbit/s 左右时会漏报（960×720，60 帧/秒）。
- 夹爪行程按本项目夹爪的尺寸把开口毫米数换算成角度，别的夹爪只能看个大概。
- 页面里不能截取录制的一段，也不能用声音对齐两台设备。这两件事现在由转换脚本做。
- 视频由浏览器解码。浏览器放不了的编码，例如部分 H.265 文件，不能播放。
- 视频分段读取，不会整个读进内存，但没有在几个 GB 的长录制上测过。画面检查和对时只看前 120 秒。
- 校正和标注存在当前浏览器里，换电脑前要先导出。
