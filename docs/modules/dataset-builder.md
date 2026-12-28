# 数据集模块

对应页面：数据集。

## 解决什么问题

客户订的是“3 小时合格数据，家庭占一半，单个采集员不超过 12%”，仓库里有的是几千条录制。要回答：够不够，差在哪，还要补采什么，这一单的成本是多少，能收多少钱。

直接把全部时长加起来会高估很多。示例订单 DEMO-A 有 8.38 小时原始数据，最后能交付的只有 2.83 小时。

## 给谁用

| 用户 | 用来做什么 |
|---|---|
| 数据产品经理 | 设定订单规则，看每一步损失了多少时长，估算成本和收入 |
| 采集运营 | 按补采计划排班，知道哪个采集员和地点不能再用 |
| 交付人员 | 冻结版本，导出清单，登记客户的验收结果 |

## 能做什么

- 为每个订单设定：目标时长，领域配额，单一场景、技能、采集员、地点的上限，必需模态，可以接受的技术问题，标注覆盖，任务结果和行为类型，数据来源，授权条件，结算规则。
- 改任何一条规则，时长、缺口、成本和结算金额立刻重算。
- 每条没有入选的录制都写明原因，可以按原因筛选。
- 给出补采计划：录哪个任务、录多少条、大约多久。补不上的部分写明为什么。
- 冻结版本。冻结后内容不再变化，录制后来被改过或删除，会提示。
- 交付、导入客户的验收结果、导出验收报告。客户退回的录制不再进入同一个订单。
- 导出十张关联数据表、条目清单、补采计划和项目文件。

订单按列表顺序挑选数据，排在前面的先选。独家订单选走的数据，后面的订单不能再用；非独家的可以共用。

## 数据对象

| 对象 | 主键 | 关联到 |
|---|---|---|
| Project 项目 | `project_id` | |
| Order 订单 | `order_id` | Project |
| Scene 场景 | `scene_id` | |
| Task 任务 | `task_id` | Scene |
| Episode 条目 | `episode_id` | Task、Scene |
| SensorStream 数据流 | `stream_id` | Episode |
| Annotation 标注 | `annotation_id` | Episode |
| QualityReport 质检报告 | `report_id` | Episode |
| Dataset 数据集版本 | `dataset_id` | Order |
| Delivery 交付 | `delivery_id` | Dataset、Order |

## 怎么算

计算方法和用途见 [指标说明](../METRICS.md#数据集和结算指标)，规则在 `configs/dataset_rules.json`。

**四个时长逐级减少。** 原始 → 已处理 → 合格 → 可验收。每条录制只算第一个没通过的原因，所以各项损失加起来正好等于总差额。

**可以接受的问题。** 每个不达标的检查归到 7 个问题之一，示例数据和真实录制用同一套名字，对应关系见 [指标说明](../METRICS.md#订单可以接受的问题)。订单勾选了某个问题，就用同一套检查规则重新判断这条录制，只是这个问题不算数：

- 视频丢帧、时差超限、画面太暗、末端位姿跳变：数据照常算能用。
- 末端位姿缺失或出错、夹爪开合不通过、没有视频：这种数据当作没有录，需要它的订单仍然不收。

没有核对的项目，以及相机标定、间隔抖动这些要人复核的项目，不能靠勾选放过去。录制自己的结论不变：质检报告里仍然写不合格，并列出是哪些问题。

**挑选。** 配额和上限同时起作用时，按时间先后或时长长短挑都会浪费数据。这里给每个配额和上限一个“价格”，越接近用满越贵，每次挑总价最低的一组。

**理论上限。** 用线性规划的对偶关系算出：无论怎么挑，最多能选多少。页面把它和实际选出的时长放在一起，就知道该改进挑选，还是该去补采。

**上限按目标时长算，不按已选时长算。** 目标 3 小时、单一采集员 12%，就是每人最多 21.6 分钟，不会因为已选的少而变化。

**补采。** 能给出订单所需模态的任务，按任务库的优先级分配缺口，并给场景和技能的上限留出余量。

## 示例订单的结果

40 个任务、1,894 条录制、3 个订单都是虚构的，录制按写明的概率随机生成（Synthetic），见 `src/umi_gripper_lab/sample_ledger.py`。下表由 `scripts/dataset_demo.js` 算出。

<!-- orders:start -->
| 订单 | 可验收 / 目标（小时） | 理论上限 | 少掉的时长，前四个原因 | 配额 | 建议补采（Estimated） |
|---|---|---|---|---|---|
| DEMO-A | 2.83 / 3 | 2.86 | 缺少必需模态 49 分钟；任务结果不符 41 分钟；技术质量不合格 38 分钟；标注没有做完 38 分钟 | 家庭差 0.4 分钟，商超差 7.5 分钟，餐饮差 2.3 分钟 | 42 条，约 0.4 小时 |
| DEMO-B | 1.45 / 2 | 1.45 | 缺少必需模态 163 分钟；技术质量不合格 31 分钟；标注没有做完 25 分钟；任务结果不符 24 分钟 | 工厂差 29.2 分钟，仓储差 4.0 分钟 | 102 条，约 0.7 小时。工厂还有 12 分钟补不上，因为现有任务的场景或技能都到上限了，需要新增别的场景或技能的任务 |
| DEMO-C | 0.60 / 0.6 | 0.60 | 任务结果不符 473 分钟；技术质量不合格 69 分钟；标注没有做完 59 分钟；领域配额已满 49 分钟 | 都够了 | 不用补采 |
<!-- orders:end -->

DEMO-A 最值得看：合格数据有 3.65 小时，已经超过目标，却只能交付 2.83 小时。原因是样板间 1、演示店 2 和采集员 06 录得太多，到了上限。该做的是换地点、换人，而不是再多录。

## 测试用例

| 编号 | 场景 | 预期 | 自动测试 |
|---|---|---|---|
| DB-01 | 每条规则各违反一次 | 各自给出对应的原因 | `each rule rejects for its own reason` |
| DB-02 | 逐级统计时长 | 每条只算一次，损失相加等于差额 | `hours are counted once at every step and the losses add up` |
| DB-03 | 三个示例订单 | 不超过任何配额和上限，选出的不低于理论上限的 97% | `quotas and caps are never exceeded and the choice is close to the best possible` |
| DB-04 | 60 个随机小例子，列举所有选法 | 理论上限从不低于真正的最优，选出的平均达到最优的 93% 以上 | `the upper bound holds against every possible choice in small cases` |
| DB-05 | 独家订单和后面的订单 | 不共用录制，客户已验收的保留 | `an exclusive order and the ones after it never share an episode; what customers accepted stays` |
| DB-06 | 手算过的成本和结算 | 一致 | `cost and settlement can be checked by hand` |
| DB-07 | 生成补采计划 | 补上缺口，不超过上限，写明补不上的原因 | `the plan fills the gap, keeps to the caps and says what recording more cannot solve` |
| DB-08 | 冻结后改数据、导入客户结果 | 发现改动，结果逐条核对 | `a version is frozen, later changes are seen, the customer's answer is read strictly` |
| DB-09 | 导出十张表 | 每个关联都能对上 | `the export holds ten linked tables without loose ends` |
| DB-10 | 导出验收报告 | 金额一致，客户名里的特殊字符不会被当成代码 | `the acceptance report escapes names and shows the amounts` |
| DB-11 | 重新生成示例录制 | 和仓库里的一致 | `test_running_it_again_gives_the_stored_ledger` |
| DB-12 | 重新计算示例订单 | 和文档里的数字一致 | `outputs/dataset_demo.json is what the modules compute today` |
| DB-13 | 示例数据、示例订单里出现的问题名 | 都是真实录制也会用的名字 | `sample data, sample orders and recordings use the same names for a problem` |
| DB-14 | 录制的夹爪不合格，订单勾选“夹爪开合不通过” | 收。两个问题要勾两项，原因里写明还差哪一项 | `an order that accepts a problem takes the recording, whichever hand or camera has it` |
| DB-15 | 订单需要的数据正好有这个问题 | 四种问题照常能用；夹爪不通过时，需要夹爪的订单仍然不收。示例数据也一样 | `an accepted problem leaves the data usable, or counts as not recorded: the same for the sample and for recordings` |
| DB-16 | 勾选全部问题，但有没核对的项目，或只录了一只手 | 不放过去 | `accepting a problem never covers what nobody has checked, or a hand that was not recorded` |
| DB-17 | 导出和冻结 | 质检报告列出问题名；冻结以后换成别的问题能看出来 | `exports name the problems, a frozen version notices another problem behind the same words` |

## 已知限制

- 接受一个问题没有程度之分。勾选“视频丢帧”以后，丢一秒和丢一半都收，具体数值要看质量报告。
- 示例数据全部虚构。成本假设、单价和合格率不代表任何公司，要换成自己的数字才有意义。
- “交付”只是登记，不会把数据发给任何人。
- 授权只记录有没有，不检查授权书本身，也不能代替法务审核。
- 结算规则只支持按时长计价，加上难度、恢复过程、附加模态、一档数量折扣和质保金。
- 数据存在当前浏览器里，不能多人同时用。换电脑前要导出项目文件。
