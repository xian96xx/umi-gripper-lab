# 产品说明

这份文档写整个平台要解决什么、现在做到哪里。单个模块的规则和用例见 [任务库](modules/task-studio.md)、[采集方案设计](modules/capture-designer.md)、[仿真实验](modules/simulation-lab.md)、[数据回放](modules/data-viewer.md)、[质量中心](modules/quality-center.md) 和 [数据集](modules/dataset-builder.md)。

## 要解决的问题

具身智能的训练数据靠人手持设备采集。采之前，很难验证机位和任务合不合适。采之后，数据坏了又很难说清是谁的问题，容易整批返工，也容易把设备的问题算到采集员头上。

| 问题 | 由哪个模块回答 | 现在做到了什么 |
|---|---|---|
| 怎么设计 Ego、Exo、Wrist、UMI 的采集方案 | Capture Designer | 在三个场景里摆相机，算出可见率、遮挡和出画，比较方案和成本 |
| 采集前怎么验证机位、遮挡和任务可行性 | Capture Designer、Simulation Lab | 机位和遮挡在方案设计页验证。任务能不能做成，用物理仿真验证，目前是 5 个单手任务 |
| 怎么设计高难度、长程、多阶段的任务 | Task Studio、Capture Designer | 任务库管理步骤、动作、成功标准、失败形式和恢复方式，指出没有任务覆盖的动作和场景。方案设计页自带三个 9～14 步的移动任务 |
| 怎么发现设备、标定、同步、轨迹和操作的问题 | Data Viewer、Quality Center | 导入的录制做 14 项检查并估算时差；仿真批次用 10 项指标逐条检查 |
| 怎么区分设备、采集员、任务和场景的问题 | Quality Center | 八类归因，证据不够时交给人 |
| 怎么留下有训练价值的失败和纠正数据 | Data Viewer、Quality Center、Dataset Builder | 标注失败和恢复的时刻，技术质量和任务结果分开判断，可以单独做成一个订单 |
| 怎么按客户的要求构建数据集 | Dataset Builder | 按配额、上限、模态、质量、结果和授权挑选，每条没入选的都写明原因，并给出补采计划 |
| 怎么算可交付时长、成本和合格率 | Dataset Builder | 四种时长、单位成本、预计结算和复用率，全部由可以修改的规则算出 |

## 给谁用

| 用户 | 主要用来做什么 |
|---|---|
| 数据产品经理 | 看一批数据合格多少、能交付多少，差在哪里 |
| 采集方案设计人员 | 摆相机，看哪里会被挡，用最少的设备达到验收要求 |
| 采集运营和现场管理 | 按机位图和部署建议架设备，按工单停用、维修、复验、恢复 |
| 数据质检人员 | 复核系统拿不准的数据，写明理由 |
| 机器人算法工程师 | 查每条数据的指标和回放，挑出能训练的部分 |
| 采集供应商 | 看哪些数据没有通过、为什么、该怎么改 |

## 五条产品规则

1. **数据好坏和任务成败分开。** 夹爪没抓住杯子，任务失败了，但只要录得清楚，这条数据就是合格的。
2. **没有证据就不下结论。** 样本太少、缺少对照时，系统写“证据不足”，不把责任算到采集员身上。
3. **恢复要看复验数据。** 勾完处理步骤不算修好，复验达标才算。
4. **预览和物理仿真分开标注。** 预览只算几何关系，不能当作物理验证的结果。
5. **每个数字都有来源标签。** 仿真生成、按公式推算和真实测量，不混在一起。

## V3.0 的验收标准

| 要求 | 怎么验证 |
|---|---|
| 九类文件都能导入，不用改格式 | `the sample imports completely and without a guess` |
| 时间偏移能校正，估算值可信 | `sample: every estimate is within its own margin of the offset that was put in` |
| 缺失的数据能查出来，没有误报 | `sample: the checks find exactly what was put in` |
| 动作、失败和恢复能标注 | `labels: marking, splitting, moving edges never leaves holes or overlaps, and never changes the old state` |
| 质量报告和页面一致 | `report: page, table and aligned data say the same as the checks` |
| 任务清单支持 CSV、Excel、JSON，字段齐全 | `the sample list is complete and has every column of the specification`、`an Excel list with a title, merged cells, minutes and mistakes` |
| 能找出重复任务，不误报相似任务 | `duplicates: the renamed pairs are found, similar but different tasks are not` |
| 配额和上限从不超出，选得接近最好 | `quotas and caps are never exceeded and the choice is close to the best possible` |
| 各级时长对得上 | `hours are counted once at every step and the losses add up` |
| 成本和结算能手算核对 | `cost and settlement can be checked by hand` |
| 十种对象互相关联 | `the export holds ten linked tables without loose ends` |
| 示例数据标明虚构 | `test_it_is_labelled_as_fictional` |

这些流程也在浏览器里走过一遍：导入示例录制，对时，加入数据集，改订单规则，冻结版本，导入客户结果，导出验收报告，再打开项目文件。

## V2.0 的验收标准

| 要求 | 怎么验证 |
|---|---|
| 相机转向墙壁，人体可见率明显下降 | `1 turning the camera to the wall loses the person` |
| 相机和人之间放货架，能检测到遮挡 | `2 a shelf between camera and person is found and named` |
| 人走出画面，出现出画事件 | `3 walking out of the picture gives an out-of-frame event at the right time` |
| 增加机位，合并后的可见率不下降 | `4 a further camera never lowers any joint result` |
| 改相机高度，画面和结果同时变化 | `5 a new camera height changes pose and result together` |
| 重复计算，结果相同 | `6 the same task and cameras give exactly the same result` |
| 相机画面是真实三维渲染，没有静态截图和假数据 | 数渲染画面里的人体像素，和射线结果比较，固定机位平均相差不到 2 个百分点 |

每一条都在浏览器里操作过，实测数字见 [模块说明](modules/capture-designer.md)。

## V1.1 的验收标准

| 要求 | 怎么验证 |
|---|---|
| 换电脑、换目录都能运行 | 在带空格和中文的目录里完整跑一遍，再跑全部测试 |
| 改掉全部编号，归因不变 | `test_renaming_every_id_does_not_change_the_answer`，两批样本也各测一次 |
| 正常设备用了原来故障设备的编号，不报警 | `test_healthy_device_with_a_formerly_faulty_id_is_silent` |
| 多台设备、多名采集员都在同一任务上失败，判为任务设计问题 | `test_same_task_failing_across_devices_and_operators_is_a_task_problem` |
| 样本不够时不判采集员的责任 | `test_too_few_samples_never_blames_the_operator` |
| 失手后重试成功的录制，进入恢复与纠正集 | `test_retry_then_success_goes_to_the_recovery_set_and_is_not_scrap` |
| 物体在目标上方没放手，不算完成 | `holding above the target is never complete`，三个场景各测一次 |
| 复验不通过，不能解锁 | `re-verification with repair … fails and keeps it stopped`，六张工单各测一次 |

V1.1 推送到 GitHub 之后，自动测试在 Windows、macOS 和 Linux 上全部通过。

## 这一版不做

- 不接真机。能导入外部录制，但自带的样本仍然是仿真的。
- 不做账号和多人协作。所有数据只存在当前浏览器里，换电脑要先导出项目文件。
- 不代替合同和财务。成本、单价和结算都是假设值，用来估算和比较。
- 不检查授权书本身，只记录有没有授权。
- 方案设计不模拟镜头畸变、光照和多人。结果还没有和真实场地对照过。
