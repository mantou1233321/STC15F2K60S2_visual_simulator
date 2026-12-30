# STC15F2K60S2 汇编语言可视化模拟器

### STC15F2K60S2 Assembly Visual Simulator

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Simulator dependencies: none](https://img.shields.io/badge/simulator_dependencies-none-brightgreen.svg)
![Tests: 134 unit + 160 browser](https://img.shields.io/badge/tests-134%20unit%20%2B%20160%20browser-blue.svg)

**中文** | [English](#english)

> **AI 声明**：本项目的全部代码、测试与文档均由 **AI 编码代理**生成（人类负责提需求、评审与反馈缺陷）。
> 模拟器**未在实物芯片上对拍验证**，芯片数据中有若干手册冲突项已逐条标注。详见文末 [AI 声明](#ai-声明)。

在浏览器里运行的 8051 / STC15F2K60S2 **指令级**汇编模拟器：写汇编 → 汇编 → **逐条执行**，
实时可视化**指令存放地址**、**内部 RAM / XRAM / SFR / 程序 Flash 每一个格子的数据变动**，
以及 **PC / SP / DPTR / PSW** 等寄存器。仿真部分零依赖、无构建步骤（原生 JavaScript + HTML + CSS）。

## 定时器与中断

[运行三路定时器联动示例](https://stc15-lab-mantou1233321.brinyfort2.chatgpt.site/#timers) · [查看模式、引脚和中断向量](stc15-sim/docs/timers.md)

PCB 上点击「定时中断」，再点击 U1，展开右侧「定时器 / 中断」。可查看计数值、溢出、已使能的请求、嵌套顺序和累计响应次数。示例预运行 6 ms，Timer1 从 P3.4 输出 2 kHz，Timer0 对这个信号计数，Timer2 独立计时，GEN1 驱动 INT0。

![定时器计数与中断响应统计](stc15-sim/docs/timers.png)

## 信号发生器与逻辑分析仪

[打开 PWM 二分频示例](https://stc15-lab-mantou1233321.brinyfort2.chatgpt.site/#signals) · [参数与接线说明](stc15-sim/docs/board.md#信号发生器与逻辑分析仪)

点击「＋ 信号发生器」添加方波、PWM、脉冲串或循环位序列。逻辑分析仪能直接选择发生器、逻辑门、触发器和探针，也能同时查看 GPIO。示例中 GEN1 输出 1 kHz、25% 占空比的 PWM，TFF1 在上升沿翻转，输出 500 Hz、50% 占空比的方波。

![发生器、二分频器与两路 GPIO 的同步波形](stc15-sim/docs/signals.png)

## 数字器件与半加器

在 PCB 工作台展开「器件库 → 逻辑门与数字器件」，可添加 18 种数字器件，包括常用逻辑门、三态缓冲器、二选一选择器、D / T 触发器和方波源。点击输出端再点输入端即可级联，也可以从属性面板选择信号源和 GPIO。

[试用半加器](https://stc15-lab-mantou1233321.brinyfort2.chatgpt.site/#gates) · [接线与时序说明](stc15-sim/docs/board.md#数字器件与半加器)

点击两个 IN 切换输入。XOR 的和接 P1.0，AND 的进位接 P1.1。单片机程序把两位结果送到 P2，D0 显示和，D1 显示进位。

![两个输入均为高时，进位灯 D1 亮](stc15-sim/docs/gates.png)

## 从断点追到引脚波形

1. **设断点**　汇编成功后，点击源码行号或运行列表的指令地址。任一芯片命中时整板暂停，目标指令尚未执行。再次点击取消，点击「断点」计数清空当前芯片的断点。
2. **反向单步**　在程序窗口按 Shift+F8 回到上一条指令，或在 PCB 上按「反向单步」回到上一个仿真时刻。多颗芯片一起回退。
3. **逻辑分析仪**　在任一窗口选择最多 32 路引脚，等待上升沿或下降沿，点击波形设置 A、B 游标。可解码 UART、I²C 和 SPI，导出当前窗口的 CSV 或 VCD。[通道设置和回退范围](stc15-sim/docs/board.md#调试与波形)

![U1 在发送串口数据前命中断点](stc15-sim/docs/breakpoints.png)

![逻辑分析仪的 UART 解码和双游标](stc15-sim/docs/analyzer.png)

## 直接运行 Keil 工程

打开 PCB 首页，点击「运行 Keil 工程」，选择包含 .uvproj 或 .uvprojx 和全部源码的 ZIP。也可点击「Keil 文件夹」直接选择目录。A51 工程自动构建并运行。C51 工程需要附带已编译的同名 HEX。

「自动接线」识别兼容的 LCD 引脚符号后，会在 PCB 上接好 LCD12864 和矩阵按键。也可在导入前选择「LCD 按键板」或「仅芯片」。在板上操作按键，点 U1 查看当前程序和寄存器，返回 PCB 继续运行。

![预接线的 LCD 按键板](stc15-sim/docs/lcd-board.png)

[导入说明、开发板按键和兼容范围](stc15-sim/docs/keil.md)

## 界面预览

工作台和程序调试器共用 VS Code 风格的深浅配色。首次打开跟随系统，点击右上角的太阳或月亮按钮切换主题。浏览器允许本地存储时会记住选择。

<details>
<summary>查看浅色模式下的 PCB 父界面和程序子界面</summary>

![浅色模式下的 PCB 工作台](stc15-sim/docs/board-light.png)

![浅色模式下的 U1 程序调试器](stc15-sim/docs/debugger-light.png)

</details>

### 电路原理图工作台

打开 [PCB 工作台](stc15-sim/docs/board.md) 即可运行双机串口示例。U1 向 U2 发送数字，U2 用数码管显示收到的值并回传。下方的总线监视器记录每次收发。

拖动网格纸平移，滚轮缩放，点击「适应窗口」查看全部器件。在右侧「器件属性」选择芯片，可分别切换 **LQFP44 / PDIP40**。引脚旁标出封装脚号，悬停导线可查看两端信号与电平。点击 LCD 或 I²C 导线，再点击所属芯片的 GPIO 即可改接。

![PCB 模拟父界面，U1 和 U2 通过 UART 双向通信](stc15-sim/docs/board.png)

### 程序模拟子界面

点击上图左侧的 **U1**，即可查看这颗芯片正在执行的汇编程序、寄存器和内存。单步执行时，板上的其他芯片也会同步推进。点击左上角的「← PCB 工作台」返回整板。

![程序模拟子界面，U1 的汇编源码、当前指令、寄存器和内部 RAM](stc15-sim/docs/debugger.png)

### 工程树与编辑模式

点击左侧工程树中的源文件或头文件，中间工作区会切换到编辑模式，已载入的固件继续运行。按 **Ctrl+Enter** 构建并载入，成功后自动显示运行模式，按 **F8** 单步或 **F5** 连续执行。双击程序清单中的指令可回到对应源码行。构建失败时保留上次载入的固件。

![编辑模式下的工程树和源码](stc15-sim/docs/project.png)

### 单芯片多文件工程

点击「多文件工程」→「多文件示例」，即可调试主程序、LED 驱动和 INC 头文件。每颗芯片独立管理源码，支持 PUBLIC / EXTRN、段分配、链接映射和整工程 HEX 导出。原单文件模式保留。

[操作与链接规则](stc15-sim/docs/linker.md) · [示例工程](stc15-sim/examples/multi-file.json) · [多文件运行截图](stc15-sim/docs/project-run.png)

### I²C 外设示例

**[数字电平输入](stc15-sim/docs/board.md#logic)** · 点击「电平输入」打开双开关示例。闭合 K1，VCC 使 P3.5 读到 1，D0 点亮。闭合 K2，GND 使 P3.3 读到 0，D1 熄灭。可在器件属性中选择其他 GPIO。

![VCC 和 GND 经单开关连接 GPIO](stc15-sim/docs/logic.png)

**[0.96 英寸 OLED 示例](stc15-sim/docs/board.md#i2c)** · 打开 PCB 工作台，点击「OLED 示例」和「运行」，拨动 PCF8574 开关即可观察 SSD1306 屏幕和 LED 联动。还可添加 AT24C02 存储器。

![OLED 与 PCF8574 联动](stc15-sim/docs/oled.png)

## 功能

**[实片烧录与串口助手](stc15-sim/docs/hardware.md)**

桌面 Chrome 或 Edge 支持 Web Serial 收发。实片烧录需在连接目标板的电脑上运行 Python 服务，识别 STC15F2K60S2 后再次确认擦写。已用模拟设备测试，尚未实片验证。

**与 Keil µVision 交换文件**

- 选择「打开 A51 / HEX」载入 [blink.a51](stc15-sim/examples/blink.a51) 或 [blink.hex](stc15-sim/examples/blink.hex)。两个示例都在 P1.0 产生方波。支持 UTF-8 和常用中文 GBK 文本，保存 A51 使用 UTF-8。
- 在 Keil 的 **Options for Target → Output** 勾选 **Create HEX File**，重新构建后打开生成的 HEX。也可以把 HEX 文本直接粘贴到编辑区，点击「汇编并载入」。复位从 0000H 执行。HEX 不包含源代码和调试符号，线性反汇编可能把数据表识别为指令。
- 「导出 HEX」从当前编辑区重新生成 Intel HEX，保留地址空洞。仅接受用户 Flash 范围 0000H～EFFFH。请在烧录前核对生成结果。
- A51 支持单文件绝对段、类型符号及常用伪指令。通用 JMP/CALL 固定使用长跳转/长调用，代码长度和时序可能与 Keil 优化结果不同。需要按 Keil 实际机器码执行时请直接导入 HEX。

**引脚模拟**

在下方点击「引脚模拟」或打开 `index.html#pins`，选择 P1.0。汇编并运行以下方波示例：

```asm
LOOP: CPL P1.0
      SJMP LOOP
      END
```

- 在默认 12 MHz 系统时钟下，CPL bit 与 SJMP 各耗时 3T。两个翻转构成一个完整周期，合计 12T（1 µs），频率 1 MHz，占空比 50%。时钟设置只影响换算，模拟速度只影响播放节奏。
- 每条指令结束时按 Px、PxM1 和 PxM0 计算空载逻辑状态。H 取所选供电电压，L 为 0 V，高阻输入与开漏释放显示 Z。显示 P0～P4 和 P5.0～P5.5 的逻辑位，实际引出取决于封装。板级支持开关输入和 UART1 收发，未计算负载效应及引脚内部传播延迟。
- 波形保留最近 80 个系统时钟周期。频率根据最近两个同向边沿计算，进入高阻或连续两个测得周期无变化时清除读数。切换视图继续采样，复位清空历史。


**执行控制**

- 单步执行（`F8`）、连续运行/暂停（`F5`，每 2 秒一条至全速自适应）、运行到光标行（`F10`）、
  复位（`F9`）、跳到程序入口、全片擦除（把 Flash 用户区全部写为 `FFH`，可撤销）

**代码与地址可视化**

- 每条指令的**存放地址**、机器码、反汇编与原始源码同排显示，当前 **PC 所在行高亮**（绿色）
- 60KB 用户程序区按 256 字节分块的占用图，**点击任一块可跳到 Flash 视图对应页**
- 板载说明：`0000H~EFFFH` 用户区、`F000H` 以上 ISP/系统区、复位向量与中断向量位置

**存储器逐格可视化**（四张视图）

| 视图 | 规模 | 说明 |
|---|---|---|
| 内部 RAM | 256 字节（16×16） | 工作寄存器区 / 位寻址区 / 用户区 / 间接寻址区着色区分 |
| 片内 XRAM | 1792 字节（28×64） | `MOVX` 访问的 AUX-RAM |
| SFR 区 | 128 个寄存器 | 显示寄存器名与值，位可寻址者给出位地址与逐位当前值 |
| 程序 Flash | 61440 字节（分页 256B/页，共 240 页） | 已编程/擦除态（`FFH`）区分，数据表（`DB`）另行着色 |

- **悬停即得**：格子绝对地址、所属区域、位地址范围、十六/十/二进制、ASCII、
  **最近一次被写入的步数与新旧值**
- **变动可视化**：绿框=本步刚写入、橙点=相对装入时已变化、黄框=SP 指向、
  蓝框=当前寄存器组、紫框=DPTR 指向
- **十六进制 / 十进制一键切换**（四张视图联动，选择会被记住）

**汇编器**

- 标准 MCS-51 全部 **255 个操作码 / 111 条指令**（STC15F2K60S2 与其指令码完全兼容）
- 伪指令：`ORG` `END` `EQU` `=` `DATA` `BIT` `DB` `DW` `DS` `CSEG AT`
- 表达式：`+ - * / MOD SHL SHR AND OR XOR NOT HIGH LOW`、`$`（当前地址）、`'A'` 字符常量
- 寻址：立即数、直接地址 / SFR 名、`R0~R7`、`@R0` `@R1` `@DPTR`、`@A+DPTR` `@A+PC`、
  位地址 `P1.0` `PSW.7` `CY` `20H.3`

**面向教学的错误提示**（都能给出可照抄的正确写法）

- 未定义符号 → 附「标号写在 `END` 之后（第 N 行）」「是不是想写 `PTDS`？」
- `MOV 0AAH,A` → 提示直接寻址 `80H~FFH` 其实是 SFR，并给出间接寻址写法
- `MOVC A,@DPTR` / `MOVX A,@A+DPTR` / `MOV @R2,A` → 指出正确写法
- 程序从 `0030H` 开始但 `0000H` 没有跳转 → 提示真机复位从 `0000H` 取指
- 每个按钮都有异常保护：内部异常会显示为红色「内部错误」，不会静默失败

**界面**

- 编辑器行号栏（与正文严格对齐、光标所在行高亮）
- 左侧工程树、中间编辑或运行视图、右侧寄存器，底部保留存储器和外设面板
- 深灰主题 + 深色滚动条；网页全屏（`Ctrl+Shift+F`）

## 快速开始

```bash
# 方式 1（推荐）：双击启动脚本，自动打开浏览器
stc15-sim/启动模拟器.cmd

# 方式 2：命令行起静态服务器
node stc15-sim/serve.mjs 8099     # 打开 http://127.0.0.1:8099/

# 方式 3：直接双击 stc15-sim/index.html（脚本都是经典 <script>，不需要服务器）
```

默认进入双机串口示例。点「运行」观察计数回传，点击芯片进入调试器。点「独立模拟器」或打开 `index.html#sim` 使用原有 RAM 求和示例。

**详细文档（中文）**：[`stc15-sim/README.md`](stc15-sim/README.md) —— 汇编语法细节、模拟器实现口径、
常见坑、验证方式与已知限制。

## 仓库内容

| 路径 | 说明 |
|---|---|
| `stc15-sim/` | 模拟器本体：指令表 / 汇编器 / CPU 内核 / SFR 数据 / 界面 / 测试 / 工具 |
| `stc15-sim/docs/` | 界面截图 |
| `research/*.json` | 芯片与指令集数据：SFR 与位地址表、256 条指令表（长度、机器周期） |
| `research/*.md` | 调研与出处：存储器映射、SFR 核对记录、19 个现成 8051 Web 模拟器调研 |
| `research/*.py` | 从官方手册与头文件生成上述数据的可复现脚本 |
| `同步到GitHub.cmd` | 一键暂存 / 提交 / 推送本工作区 |

## 不在仓库里的东西（有意排除）

- `research/raw/`、`research/parsed/`：STC 官方手册 PDF（26MB）、Intel 8086/MCS-51 手册（82MB）、
  以及 19 个开源项目的源码快照 —— 其中部分项目**无许可证**或为 **GPL**，**禁止再分发**，
  只作本地核对用。它们的出处与用途记录在 `research/*.md` 中，可据此自行获取。
- 浏览器测试截图与 DOM dump（可由 `stc15-sim/test/run-ui-test.cmd` 随时重新生成）。

## 芯片数据从哪来（可复现）

1. `research/stc15f2k60s2-sfr.json` —— 由 `research/extract_sfr.py` 从 STC 官方手册 +
   三处 GitHub 头文件镜像交叉核对生成（98 个 sfr / 108 个 sbit，含位地址、复位值、位域）。
2. `research/8051-opcodes.json` —— 由 `research/parse_*.py`、`build_final.py` 等脚本从
   Keil / Actel Core8051 / Atmel 4316E / Intel MCS-51 手册等 **7 个来源**交叉比对生成
   （256 条操作码的长度与机器周期）。
3. `stc15-sim/js/sfr-data.js` —— 由 `node stc15-sim/tools/gen-sfr-data.mjs` 从第 1 步的 JSON
   自动生成，**不要手改**。

## 测试

```bash
node stc15-sim/test/run-tests.mjs             # 134 项：汇编编码 + 指令语义 + 综合程序
node stc15-sim/test/cross-check-opcodes.mjs   # 与外部权威指令表逐条比对（长度/周期/助记符）
```

浏览器集成自测：先启动 `serve.mjs`，再打开 `http://127.0.0.1:8099/test/ui-selftest.html`
（160 项，覆盖渲染、单步、内存可视化、滚动条、Flash 视图、异常路径等）。

其中交叉校验结果：**长度 256/256、传统 8051 机器周期 256/256、助记符 256/256 全部一致（0 处差异）**。

## 已知限制

- T0、T1、T2 支持计时、外部计数和时钟输出。板级 UART1 模式 1 支持轮询和中断，波特率仍在属性中设置。ADC、PCA、SPI、UART2 等仅接入中断标志仲裁，未完整模拟片上外设。
- **时序**采用 [STC15 官方手册](https://www.stcmicro.com/datasheet/STC15F2K60S2-cn.pdf) 第 456～460 页 STC-Y5 1T 指令表，每条指令占 1～6 个系统时钟。MOVX 采用片内 XRAM 时序。请填写分频后的系统频率，暂不模拟动态分频、片外总线等待或指令内部引脚延迟。
- REG51.INC 和 REG52.INC 使用内置符号代替。多文件模式支持工程内 INC 和源码链接。支持常量条件汇编，暂不支持宏及 C51 源码编译。

## AI 声明

**本项目的全部代码、测试与文档均由 AI 编码代理生成**（模型：DeepSeek Harness 的 deepseek-flash 代理），
由人类提出需求、审查结果，并根据实际使用中的问题推动迭代。具体说明：

1. **代码**：模拟器内核、汇编器、Web 界面、测试脚本与文档均为 AI 编写。人类负责需求设定与验收，
   并贡献了多条关键缺陷报告 —— 例如「只写标号、不写指令的行被判为非法指令」的汇编器缺陷、
   「点载入既不报错也没反应」的异常链（内部状态索引失效导致点击处理器中途抛异常）、
   源码列被省略号截断等问题，都是人类实测发现后修复的。
2. **芯片数据**：SFR 表、位地址表与 256 条指令表由 AI 从**公开资料**整理 ——
   STC 官方手册（含页码/行号记录）、多家 GitHub 头文件镜像、Keil / Actel Core8051 /
   Atmel 4316E / Intel MCS-51 手册等，并做了**脚本化交叉校验**（见上文「测试」）。
3. **未在真实硬件上验证**：指令语义与寄存器行为依据文档与参考表实现，由自动化测试覆盖，
   **没有在实物 STC15F2K60S2 上对拍**。手册中仍有若干冲突或未证实项
   （如 IE2 位分配、PSW 复位值、XRAM 片内/片外分界 `0700H`、用户区最后 14 字节归属），
   已在 `research/stc15f2k60s2-memory.md` 中逐条标注为"未证实"。若用于课程作业、产品设计或
   硬件调试，请以官方手册与实物测试为准。
4. **外设仅部分实现**（见「已知限制」）。
5. **AI 也下载了第三方资料**用于核对，其中含无许可证或 GPL 项目，**均未入库**（见 `.gitignore`）。
6. **不提供任何担保**：本项目按「现状」提供，作者与 AI 均不对使用后果负责。

## 许可证

本项目采用 **MIT 许可证** —— 详见 [`LICENSE`](LICENSE)。

你可以自由使用、修改、分发（含商用），只需保留版权声明与许可证原文。软件按「现状」提供、不附带任何担保；
由于本项目由 AI 生成且**未在实物芯片上验证**（见 [AI 声明](#ai-声明)），用于正式场合前请自行复核。

> 本仓库不含任何第三方源码或手册（见 [不在仓库里的东西](#不在仓库里的东西有意排除)）；
> `research/` 下为事实性数据表与调研笔记，第三方资料的出处列在 `research/*.md` 中。

---

## English

**English** | [中文](#stc15f2k60s2-汇编语言可视化模拟器)

> **AI disclosure**: every line of code, every test and this documentation were generated by an
> **AI coding agent** (the deepseek-flash agent of DeepSeek Harness), steered by a human who set the
> requirements, reviewed the results and reported bugs. The simulator has **not been validated
> against physical silicon**, and several manual conflicts are explicitly flagged as unverified.
> See the full [AI disclosure](#ai-disclosure) below.

A browser-based, **instruction-level** simulator for the 8051 / STC15F2K60S2 microcontroller:
write assembly → assemble → **step through it instruction by instruction**, with live visualization of
where each instruction lives, of **every byte of internal RAM / XRAM / SFR / program Flash**, and of the
**PC / SP / DPTR / PSW** registers. The simulator uses zero dependencies, no build step (vanilla JavaScript + HTML + CSS).

## Interface preview

![PCB workbench with two MCUs connected over UART](stc15-sim/docs/board.png)

Click **U1** on the board to inspect its source, current instruction, registers and memory. Use the top-left button to return to the PCB.

![U1 program debugger](stc15-sim/docs/debugger.png)

## Features

[Hardware tools](stc15-sim/docs/hardware.md) include a Web Serial terminal and an optional Python ISP service. Install requirements-isp.txt and run isp_server.py locally. Tested with mock devices only. Back up the target before programming.

Open A51, ASM or Intel HEX files from the project pane. Select a file to edit it. A successful build switches the central workspace to the instruction listing. Double-click an instruction to return to its source line. For Keil projects, enable **Options for Target → Output → Create HEX File**, rebuild and open the HEX output. Linear disassembly may interpret data as instructions. Export uses the current editor contents.

**Execution control**

- Step (`F8`), run/pause (`F5`, 1–5000 instructions per frame), run-to-cursor (`F10`),
  reset (`F9`), jump-to-entry, and a chip-erase that overwrites the whole user Flash area with `FFH` (undoable)

**Code and address visualization**

- Each instruction is listed with its **storage address**, machine code, disassembly and the original
  source line; the row containing the **PC is highlighted**
- A 60 KB code-space occupancy map in 256-byte blocks — **click any block to jump to that Flash page**
- Built-in notes on the memory map: user area `0000H~EFFFH`, ISP/system area above `F000H`,
  reset vector and interrupt vector locations

**Byte-level memory visualization** (four views)

| View | Size | Notes |
|---|---|---|
| Internal RAM | 256 bytes (16×16) | register banks / bit-addressable area / user area / indirect-only area are tinted |
| On-chip XRAM | 1792 bytes (28×64) | AUX-RAM accessed by `MOVX` |
| SFR space | 128 registers | names + values; bit-addressable ones show bit addresses and per-bit values |
| Program Flash | 61440 bytes (paged, 256 B/page, 240 pages) | programmed vs. erased (`FFH`), data tables (`DB`) tinted differently |

- **Hover any cell** for its absolute address, memory region, bit-address range, hex/dec/binary,
  ASCII, and the **step number plus old→new value of the most recent write**
- **Change visualization**: green = written by the current step, orange dot = changed since load,
  yellow = SP, blue = current register bank, purple = DPTR
- **Hex/decimal display toggle** that applies to all four views and is remembered

**Assembler**

- All **255 opcodes / 111 instructions** of the standard MCS-51 set (STC15F2K60S2 is opcode-compatible)
- Directives: `ORG` `END` `EQU` `=` `DATA` `BIT` `DB` `DW` `DS` `CSEG AT`
- Expressions: `+ - * / MOD SHL SHR AND OR XOR NOT HIGH LOW`, `$`, `'A'`
- Addressing modes: immediate, direct / SFR names, `R0~R7`, `@R0` `@R1` `@DPTR`, `@A+DPTR` `@A+PC`,
  bit addresses (`P1.0`, `PSW.7`, `CY`, `20H.3`)

**Teaching-oriented diagnostics** — each one tells you the correct form to copy

- Undefined symbol → "that label is defined on line N, but *after* `END`", or "did you mean `PTDS`?"
- `MOV 0AAH,A` → explains that direct addresses `80H~FFH` are SFRs, and shows the indirect form
- `MOVC A,@DPTR`, `MOVX A,@A+DPTR`, `MOV @R2,A` → points out the legal syntax
- Program starting at `0030H` without a jump at `0000H` → explains that a real chip fetches from `0000H`
- Every button is wrapped in exception handling, so an internal error is shown in red instead of
  silently doing nothing

## Quick start

```bash
# Option 1 (recommended on Windows): double-click the launcher, the browser opens automatically
stc15-sim/启动模拟器.cmd

# Option 2: serve the folder and open the URL
node stc15-sim/serve.mjs 8099      # then open http://127.0.0.1:8099/

# Option 3: just open stc15-sim/index.html directly (plain <script> tags, no server needed)
```

The default board links two STC15 instances via UART1 (mode 1, 8N1). Click a chip to debug its firmware, drag devices to arrange them, or click TX then RX to connect them. The board uses a shared 12 MHz time base and manually configured baud rates. Open `index.html#sim` for the standalone debugger.

## Repository layout

| Path | Contents |
|---|---|
| `stc15-sim/` | The simulator: instruction table / assembler / CPU core / SFR data / UI / tests / tools |
| `stc15-sim/docs/` | Screenshots |
| `research/*.json` | Chip and instruction-set data: SFR + bit-address table, 256-entry opcode table (length, machine cycles) |
| `research/*.md` | Research notes and provenance: memory map, SFR cross-check record, survey of 19 existing 8051 web simulators |
| `research/*.py` | Reproducible scripts that derive the data above from the official manual and header mirrors |

## What is deliberately **not** in this repository

- `research/raw/` and `research/parsed/`: the STC official manual (26 MB), Intel 8086 / MCS-51 manuals (82 MB)
  and source snapshots of 19 open-source projects — several of which are **unlicensed or GPL** and therefore
  **must not be redistributed**. They were used locally for cross-checking only; their sources and purpose are
  documented in `research/*.md` so they can be re-fetched.
- Browser test screenshots and DOM dumps (regenerate with `stc15-sim/test/run-ui-test.cmd`).

## Where the chip data comes from (reproducible)

1. `research/stc15f2k60s2-sfr.json` — produced by `research/extract_sfr.py` from the STC official manual plus
   three GitHub header mirrors (98 SFRs / 108 sbits, with bit addresses, reset values and bit fields).
2. `research/8051-opcodes.json` — produced by `research/parse_*.py` and `build_final.py` by cross-checking
   **7 independent sources** (Keil, Actel Core8051, Atmel 4316E, Intel MCS-51 manuals, …) for all 256 opcodes.
3. `stc15-sim/js/sfr-data.js` — generated by `node stc15-sim/tools/gen-sfr-data.mjs` from step 1. **Do not edit by hand.**

## Tests

```bash
node stc15-sim/test/run-tests.mjs             # 134 checks: assembler encoding, instruction semantics, whole programs
node stc15-sim/test/cross-check-opcodes.mjs   # diff against external authoritative tables
```

Browser integration suite: start `serve.mjs`, then open
`http://127.0.0.1:8099/test/ui-selftest.html` (160 checks: rendering, stepping, memory visualization,
scrollbars, Flash view, error paths, …).

Cross-check result: **lengths 256/256, classic 8051 machine cycles 256/256, mnemonics 256/256 — zero differences.**

## Known limitations

- T0–T2 support internal clocks and external counters. Interrupts nest by priority and dispatch at instruction boundaries. Entry overhead is estimated at four clocks. ADC, PCA, SPI and UART2 have flag-based interrupt dispatch only.
- **Timing** follows the STC-Y5 1T instruction tables (printed pages 456–460), with 1–6 system clocks per instruction and internal XRAM timing for MOVX. GPIO is sampled at instruction completion. Set the effective system clock manually. Dynamic clock division and external bus timing are not simulated.
- REG51.INC and REG52.INC use built-in symbols. Each MCU supports a separate multi-file A51 project with local includes, PUBLIC / EXTRN, relocatable segments and linked HEX export. Keil ZIP and folder import supports A51 source builds with constant IF conditions. C51 and OBJ/LIB targets require prebuilt HEX output.

## AI disclosure

**All code, tests and documentation in this project were generated by an AI coding agent**
(the deepseek-flash agent of DeepSeek Harness), driven by a human who set the requirements, reviewed the
results and pushed iterations based on real-world use. Specifically:

1. **Code**: the CPU core, assembler, web UI, test suites and documentation were written by the AI.
   The human set requirements and acceptance criteria, and contributed several critical bug reports —
   e.g. a label-only line (`CZX:`) being rejected as an illegal instruction, a "clicking *assemble* does
   nothing and reports nothing" exception chain (a stale index made the click handler throw halfway),
   and source-column text being truncated with an ellipsis.
2. **Chip data**: the SFR table, bit-address table and 256-entry opcode table were compiled by the AI from
   **public sources** (STC official manual with page/line references, several GitHub header mirrors, and
   Keil / Actel Core8051 / Atmel 4316E / Intel MCS-51 manuals) and then **cross-checked by scripts**.
3. **Not validated on real hardware**: instruction semantics and register behaviour follow the documentation
   and reference tables and are covered by automated tests, but were **never compared against a physical
   STC15F2K60S2**. Several manual conflicts remain (IE2 bit layout, PSW reset value, the `0700H`
   on-chip/off-chip XRAM boundary, ownership of the last 14 bytes of the user area) and are explicitly marked
   as unverified in `research/stc15f2k60s2-memory.md`. For coursework, product design or hardware debugging,
   trust the official manual and real measurements instead.
4. **Peripheral emulation is partial** (see "Known limitations").
5. **The AI also downloaded third-party material** for cross-checking; anything unlicensed or GPL is
   excluded from this repository (see `.gitignore`).
6. **No warranty**: this project is provided "as is", without any guarantee of correctness or fitness.

## License

Released under the **MIT License** — see [`LICENSE`](LICENSE).

You are free to use, modify and redistribute it (including commercially) as long as the copyright notice
and the license text are preserved. The software is provided **"as is", without warranty**; since this
project is AI-generated and has **not been validated against real hardware**
(see the [AI disclosure](#ai-disclosure)), please verify it yourself before relying on it.

> This repository contains no third-party source code or manuals
> (see [What is deliberately **not** in this repository](#what-is-deliberately-not-in-this-repository));
> the data under `research/` consists of factual tables and research notes whose sources are listed
> in `research/*.md`.
