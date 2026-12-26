# PCB信号仿真 · PCB Signal Simulator

[中文](#中文) · [English](#english) · [版本记录 / Changelog](CHANGELOG.md)

`#嘉立创EDA AI生态热身赛`

[目标验收表](ACCEPTANCE.md) · [仿真开发时间线](DEVELOPMENT.md)

> **本项目的代码、文档与仿真模型均由 AI 生成，仅供参考。**
>
> **All code, documentation, and simulation models in this project are AI-generated and provided for reference only.**

## 中文

嘉立创 EDA 专业版 SI / PI 打板前初筛扩展。[下载 v1.0 公测版](https://github.com/Durnksoul/eda-interface-check/releases/tag/v1.0)

历史工具生态赛道参赛准备稿对应 PCB 信号仿真 v0.8.5。重点展示 PCB 网表识别、USB-C 两种插向的通道仿真，以及回流无法确认时如何给出有依据的档位结论。立项资格按主办方核定，早期差分网络助手及仿真功能的开发记录见 [开发时间线](DEVELOPMENT.md)。

### 安装与前置条件

| 使用方式 | 前置条件 |
| --- | --- |
| 直接导入 `.eext` | 嘉立创 EDA **专业版 4.1.105 至 4.x**。已连接到绘有走线的 PCB 编辑页。已通过 CLI 读取的是 4.1.128，较早 4.x 版本需要支持当前网表、圆弧和叠层 API。 |
| 从源码构建 | 完整打包需 Windows x64、.NET Framework csc、npm 和官方 Node.js 24.14.1 win-x64，可用 PCB_NODE_X64 指定。导入无需安装 Node.js。 |
| 板内规则识别与仿真 | 导入扩展即可离线使用。内置 CPU 求解器计算阻抗、扫频和眼图。 |
| 联网 AI 识别 | 在「AI 模型」中保存支持的 HTTPS Base URL、格式和模型 ID。确认发送时填入有效 API Key。目标服务需支持跨域，嘉立创需允许该扩展外部交互。 |
| 本机 Agent 桥接 | Windows x64、内置安装器及已登录或配置的官方 CLI。需允许外部交互。 |
| 原厂资料补模 | 安装 Poppler 的 `pdftotext` 并启动内置助手（源码可用 `npm run agent:bridge`）。通过 AI 提取的器件资料还需配置联网 AI。KEMET 规格书可直接核对。使用内置、本机和在线目录模型无需 Poppler。 |
| 桌面 Codex | 用支持 Codex 的 ChatGPT 账号登录桌面 App，在 Codex 中打开本地项目目录。安装含官方 CLI 的嘉立创 EDA 专业版桌面客户端并打开目标 PCB。具体步骤见下文。 |

阻抗和眼图初筛需要板上实际走线、叠层（铜厚、介质厚度和介电常数）及相应的覆铜数据。扩展内置板内求解器。LTspice 或 ngspice 只用于复核导出的 HDMI SPICE 网表。手动添加和仿真可在无 AI 时使用。

`npm ci` 安装源码构建依赖。PowerShell 若拦截 `npm.ps1`，可用 `npm.cmd`。

```bash
npm ci
npm run build
```

在嘉立创 EDA 中打开 **高级 → 扩展管理器 → 导入**，选择 `插件输出目录/pcb-differential-assistant_v*.eext` 并启用。打开目标 PCB 后，从 **高级 → PCB信号仿真 → SI 信号完整性 → 接口仿真** 进入。若旧版 v0.3.0 使管理器打不开，按官方说明处理旧扩展后再导入新版。 [嘉立创 EDA 安装](https://prodocs.lceda.cn/cn/api/guide/how-to-install.html) · [错误恢复](https://prodocs.lceda.cn/cn/api/guide/error-handling.html)

按上述命令构建本地安装包与配套桥接助手。 [版本记录](CHANGELOG.md)

### 整板仿真报告

在 **高级 → PCB信号仿真 → SI 信号完整性 → 整板分析** 点「一键分析整板」。默认先扫描有名信号布线，再深入最多 8 条。高级设置可改数量、比较所有档位或使用联网 AI 排序。「风险定位」查看问题并放大，「仿真报告」预览和导出。原高速信号初筛位于「接口仿真」。

在「AI 模型设置」选择已配置的 Agent 或 API，返回 SI 刷新配置。官方工具管理登录。

### PI 电源完整性

「整板分析」先用本机资料。高级设置核对自动负载及场景，只有点击联网按钮才查册。「直流压降」选供电和负载焊盘，填电压、电流，补同一对器件的地脚才能评估完整回路。「PDN 阻抗」还需地回流、阶跃和寄生参数。切换后重新计算。在「风险定位」查看热点，「仿真报告」导出 JSON。手册静态电流不含外载，未算网络须单独核对。

内层用接近对称、双面同网连续地参考的带状线近似。未用孔段按附加电容估算。相邻线给出几何风险，对满足模型假设的同层并行线给出近端耦合估计。优化情景比较可计算的线宽、间距和回流距离，PCB 保持只读。实际终端、边沿或驱动模式缺失时，通用信号给出可计算的板内估算。 [带状线近似](https://www.ti.com/lit/an/snla035/snla035.pdf) · [串扰模型参考](https://www.signalintegrityjournal.com/articles/2722-coupled-transmission-lines-and-crosstalk)

通过官方 CLI 运行整板报告，先用 `inventory` 核对当前板，再传入 `boardId`。操作名为 `board-report`。可设 `maxChannels: 0` 仅做首轮、`allModes: true` 比较深入通道全部档位，或用 `summaryOnly: true` 减少输出。

### CPU 仿真与电脑配置

扩展内置的数值求解器在**本机 CPU** 上运行。它用 PCB 的走线几何和叠层估算阻抗，把过孔、参考层开口和已知器件加入分段传输线模型，计算插入损耗、反射和归一化眼图。USB 2.0 的分叉回并网络用节点导纳求解。结果用于板内工程初筛。 [通道与眼图代码](src/hdmi-channel.mjs) · [USB 2.0 分支求解代码](src/usb2-network.mjs)

USB 2.0 高速档可从 PCB 读取电源覆铜、独立铜填充、走线、焊盘和过孔，计算换层点到地的回流阻抗并计入两种插向的眼图。遇到相邻或下一层的有效参考铜时，按实际距离估算。报告会说明影响判档的剩余缺项。 [回流模型](MODEL-CATALOG.md#usb-20-回流证据--usb-20-return-path-evidence)

单条通道的数值求解主要在一个 JavaScript 线程上执行。比较多个档位时，每档都会跑一次相应的求解，因此升级 CPU 优先看单核性能。更多核心有助于同时运行嘉立创 EDA、浏览器和其他程序。独立显卡可按 EDA 的图形显示需求选配。内置求解器只用 CPU，模拟阻抗、扫频和眼图可离线完成。 [档位比较代码](src/signal-app.mjs) · [嘉立创 EDA 专业版官方配置指南](https://prodocs.lceda.cn/cn/faq/others/)

下面是本项目给 Windows 桌面用户的配置建议。最低档按小板、单通道和单档位估算选配，推荐档适合经常比较多个档位或反复计算整口。配置建议来自宿主软件要求和当前求解方式，具体耗时随 PCB、档位、仿真方向和分支复杂度变化。

| 项目 | 最低建议 | 推荐配置 |
| --- | --- | --- |
| 系统 | Windows 10 或 11，64 位。嘉立创 EDA 专业版版本见上方安装条件 | Windows 11，64 位 |
| CPU | 4 核级桌面 CPU，例如 Intel Core i3-12100。AM4 平台也可用 AMD Ryzen 5 5600G 这一档 | 台式机 Intel Core i5-12400 或 AMD Ryzen 5 7600；笔记本 AMD Ryzen 5 7640HS。均可选择同等级或更快的型号 |
| 内存 | 8 GB，适合小板和单档位 | 16 GB；经常打开大 PCB 和多个程序时建议 32 GB |
| 图形 | EDA 能正常渲染 PCB 的集显与驱动，例如上表 CPU 自带的集显 | 日常使用集显即可，按 EDA 画布渲染需求选配独显 |
| 存储 | 128 GB 系统 SSD，并为项目、缓存和导出结果预留空间 | 单盘装系统和保存项目时建议 512 GB SSD |

如果是为这项仿真新配台式机，优先考虑 **Ryzen 5 7600 + 16 GB 内存**。已有 **Core i5-12400 + 16 GB** 也属于推荐档。上述 CPU 是选型示例，未在这些配置上做同板、同档位的对比测速。 [Intel i3-12100](https://www.intel.com/content/www/us/en/products/sku/134584/intel-core-i312100-processor-12m-cache-up-to-4-30-ghz/specifications.html) · [Intel i5-12400](https://www.intel.com/content/www/us/en/products/sku/134586/intel-core-i512400-processor-18m-cache-up-to-4-40-ghz/specifications.html) · [AMD Ryzen 5 5600G](https://www.amd.com/en/support/downloads/drivers.html/processors/ryzen/ryzen-5000-series/amd-ryzen-5-5600g.html) · [AMD Ryzen 5 7600](https://www.amd.com/en/products/processors/desktops/ryzen/7000-series/amd-ryzen-5-7600.html) · [AMD Ryzen 5 7640HS](https://www.amd.com/en/products/processors/laptop/ryzen/7000-series/amd-ryzen-5-7640hs.html)

联网 AI 在服务端执行候选高速信号识别和结果解读。本表覆盖嘉立创 EDA 和内置 CPU 求解器。

### 三个可运行的仿真用例

在仓库根目录执行 `npm ci`，然后任选以下命令。输入是随源码提供的合成 PCB 测试数据，可离线运行。

| 用例 | 运行命令 | 预期结果 |
| --- | --- | --- |
| 无协议前缀的 USB-C 网名 | `node --test --test-name-pattern "Type-C pin mapping" test/signal-identification.test.mjs` | 从 A6/B6、A7/B7 的真实引脚映射识别 `D+ / D-`，无需模型请求。 |
| Type-C 两种插向与过孔支线 | `node --test --test-name-pattern "unused pin is an open stub" test/channel-model.test.mjs` | 更换插向后，工作的接触脚和悬空支线互换。过孔按实际位置进入主线或支线。 |
| 低速和高速回流不确定场景 | `node --test --test-name-pattern "conditional short-path estimate" test/channel-model.test.mjs` | 短通道的 12 Mb/s 得到有条件结论，480 Mb/s 保留「回流未确认」。缺少其它关键模型或走线变长时，12 Mb/s 也保留待判断。 |

运行 `npm test` 可执行全部离线测试。Codex 联网样例已用 GPT‑5.6 Terra 识别合成的 MIPI CSI‑2 数据对。 [复现命令与运行记录](MODEL-VERIFICATION.md)

### 功能与范围

| 功能 | 用法 |
| --- | --- |
| 接口仿真 | 面板列出 AI 在当前 PCB 识别、并由网表核对过的已布线接口，以及你手动添加的信号。选择信号后可仿真一个档位，或点「比较各档位」逐行查看判断。RGMII 可选单线。 |
| HDMI 档位 | Type A 端口可选 TMDS 或 FRL。TMDS 可调整分辨率、刷新率和色深，FRL 可选 FRL1–FRL6。可逐对计算、判断整口或比较各档位。 |
| TF／microSD | 按卡座引脚识别 CLK、CMD 和 DAT。可对单线或整个卡座初筛，支持 SPI 和原生 SD 1 位／4 位。 |
| 存储总线与待确认信号 | 按料号和焊盘核对 ISSI IS62／65WV51216EALL／EBLL 44 引脚并行 SRAM 与 Winbond W25Q128JV 受支持的 8 焊盘封装。按主控和存储器分组，展示全网阻抗、回流及分支，估算端点间最短铜线路径时延。未知协议可保留单线初筛，并逐条查看 AI 核对原因。 |
| SPICE 网表导出 | 从 HDMI 结果导出 `.cir`，可在 LTspice 或 ngspice 中复核无损 AC 扫频。 |

报告给出「预计能用」「预计不能用」「满足所列条件时预计能用」或「数据不足，无法判断能否使用」，并显示具体原因。结果是板内估算，整机还受收发器、线缆和串扰影响。安装包含完整的内置求解代码。 [微带模型背景](https://qucs.sourceforge.net/tech/node75.html) · [TI 边耦合微带近似](https://www.ti.com/lit/ug/snla188/snla188.pdf#page=27)

- **档位**。默认 1080p60 RGB 8-bit。分辨率预设覆盖 720p、1080p、1440p、超宽屏、4K、5K 和 8K。刷新率可选常见影视及电竞档位，也可自行输入。颜色格式支持 RGB / 4:4:4、YCbCr 4:2:0 和 8、10、12-bit 色深。4:2:0 需要两端及 EDID 支持。
- **时序**。常见 CTA 档位使用标称像素时钟，其他档位采用 CVT-RBv2 估算。已知 EDID 像素时钟时可手动填入。求解器按所选档位计算 TMDS 时钟、数据速率和奈奎斯特频率，并按位周期缩放假设边沿。
- **带宽边界**。超过 340 MHz 的 TMDS 字符速率要求两端支持 SCDC 和扰码。TMDS 眼图计算限于 600 MHz 及以下。超限时可切换 FRL 初筛或调整色度及位深。 [AMD HDMI 时钟说明](https://docs.amd.com/r/en-US/pg236-v-hdmi-rx-ss/Clocking) · [HDMI 带宽说明](https://www.hdmi.org/spec2sub/res-bandwidth)
- **HDMI FRL**。六档总线原始速率为 9、18、24、32、40、48 Gb/s。前三条数据差分对用于全部档位，四通道档启用原 TMDS 时钟对作为第 4 条数据通道。报告列出阻抗、插损、板内眼图及通道时延差，实际工作还需端点和线缆支持、SCDC 训练及接收均衡；板内估算未执行 HDMI 合规测试。 [FRL 速率](https://www.synopsys.com/verification/verification-ip/display/hdmi.html) · [TI 通道映射](https://www.ti.com/lit/an/slla633/slla633.pdf#page=3)
- **TF／microSD**。选中已识别的卡座信号后，「整卡座初筛」可选 SPI 的 400 kHz 初始化和 12.5／25 MHz 运行，或原生 SD Default Speed、High Speed。4 位 SD 还可选 UHS-I SDR12／25／50／104 和 DDR50。报告核对档位所需的信号是否布线，计算 CLK 谐波衰减、CMD／DAT 眼图和相对 CLK 的铜线时延。UHS-I 档位的 1.8 V 指 I/O 电平，需要核对主机、卡、上拉和调谐。当前范围到 UHS-I。 [SD Association 速率表](https://www.sdcard.org/developers/sd-standard-overview/bus-speed-default-speed-high-speed-uhs-sd-express/) · [SD 物理层规范](https://www.sdcard.org/cms/wp-content/themes/sdcard-org/dl.php?f=Part1_Physical_Layer_Simplified_Specification_Ver7.10.pdf#page=37)

**其他接口档位**覆盖 USB 2.0 LS/FS/HS、USB 3.x 5/10 Gb/s 每通道和双通道档、SATA 1.5/3/6 Gb/s、MIPI CSI/DSI D-PHY 0.5–9 Gb/s 每通道、屏用 7:1 LVDS 的 25–148.5 MHz 像素时钟、DP/eDP RBR–UHBR20、PCIe Gen 1–5、以太网 MDI 与 RGMII 的 10/100/1000 Mb/s。完整档位与 CLI ID 见 [速率预设](src/signal-modes.mjs)。[USB-IF USB 3.2](https://usb.org/usb-32-0) · [MIPI D-PHY](https://www.mipi.org/specifications/d-phy) · [VESA DP 档位](https://vesa.org/wp-content/uploads/2019/11/VESA-DP-Tech-Update-2019-Workshop-Japan.pdf#page=17) · [PCI-SIG PCIe 速率](https://pcisig.com/what-bit-rates-does-pcie-50-specification-support-and-how-does-it-compare-prior-pcie-generations)

**计算模型**。按外层直线、圆弧、焊盘形状和贯穿过孔还原实际走线，包含可确认的串阻、隔直电容、开路支线及接电阻、电容或已建模 ESD 的一级支线。回流开口按轨迹采样，用同一参考层到附近地铜的横向距离做典型和保守估算。探查范围为 2.5 mm。过孔按板厚、孔径、避空和最近地过孔建模；避空不全或地过孔超过 3 mm 时列出复核条件。长开口、复杂分支、断线、不对称串联件及未知器件会列明无法判断的原因。

**接口条件**。USB 2.0 检查两个方向。USB 3.x 5 Gb/s 额外给出 USB-IF 参考均衡的敏感度结果；双通道档和更高速档需核对其他通道和收发器。D-PHY 的结果覆盖 HS，识别到 GM8775C 时应用 1 Gb/s/通道上限。以太网 MDI 报告所选铜段的频响，磁性器件和网线需按档位确认。RGMII 按 CMOS 负载估算，报告已识别的 RTL8211F 延时绑带，仍需核对两方向的 MAC/PHY 配置与 setup/hold。PHY 参考时钟可选 25/125 MHz。 [USB-IF 参考均衡](https://www.usb.org/sites/default/files/USB_Superspeed_Equalizer_Design_Guidelines_2011-06-10.pdf#page=9) · [TI RGMII 时序](https://www.ti.com/lit/an/snla243/snla243.pdf)

**USB-C 的 USB 2.0 支线**。A6/B6 同网且 A7/B7 同网时，扩展按实际连接器引脚自动识别，即使网名只有 `D+`、`D-`。每个档位分别计算两个插向及各自的双向眼图指标，另一侧引脚按包含焊盘电容和贯穿过孔的开路支线处理。图表可以切换插向，并显示受走线参考地与支线影响的结果。待确认的信号仍由所选 AI 补认，面板保留手动添加供补救。[TI USB Type-C 布局参考](https://www.ti.com/lit/an/slla459/slla459.pdf)

**USB 2.0 回流初筛**。按档位使用最快发送边沿，并用叠层估计主线、过孔与最长支线的往返时延。1.5 和 12 Mb/s 在估算往返时延不超过最快边沿的 10%，且两种模型的双向眼图、插损和时延差都达到初筛门限时，可以给出有条件判断。连续的电源覆铜只在典型算例中假设为交流参考，保守算例仍按回流绕行估算。网表直连去耦、对地保护件和跨保险丝或磁性器件的去耦只用于列出证据，不能确认路径的高频阻抗。480 Mb/s 在回流无法确认时保留待判断状态。10% 是扩展的工程初筛阈值。[USB 2.0 规范](https://www.usb.org/document-library/usb-20-specification) · [TI 参考层切换与回流](https://www.ti.com/lit/an/slla284g/slla284g.pdf#page=17)

**USB 2.0 高速回流证据**。对可定位的电源参考支路，报告由信号过孔和实际焊盘坐标算出的路径长度及传播时延下界、直线投影的同网覆铜比例。覆盖比例表征投影范围，实际铜路可能绕行或换层。对可识别的 BORN C152024 保护管显示按标称结电容算出的理想容抗，对 BHFUSE C883112 保险丝显示数据表的直流电阻参数和后级并联电容标称值。远端支路作为独立证据展示，整条回流的高频阻抗仍需要分布参数模型或实际测量。[C152024 参数](https://jlcpcb.com/partdetail/BORN-BDFN2C051V/C152024) · [BHFUSE BSMD0805 参数](https://datasheet.lcsc.com/datasheet/pdf/37ba15b8f21d7cb6355030343da3669a.pdf#page=2)

**保护器件**。内置 RCLAMP0524P、RClamp0524PA（C40960）、0402ESDA-05N 和 ESD5344D 的等效电容/寄生模型。RClamp0524PA 的保护负载只加在数据手册列出的输入引脚，配对时使用 0.30 pF 典型值和 0.40 pF 上限。封装电感采用等效估计。HDMI 整口和比较表展示已计算的损耗、阻抗和眼图指标，同时交代影响结论的缺项。 [RClamp0524PA 数据手册](https://datasheet.lcsc.com/lcsc/1809200030_SEMTECH-RClamp0524PATCT_C40960.pdf#page=2) · [0402ESDA-05N](https://www.lcsc.com/product-detail/Diodes-ESD_Bourne-Semicon-Shenzhen-0402ESDA-05N_C316049.html)

### AI 模型

在 **高级 → PCB信号仿真 → AI 模型设置** 选择调用方式。

- **本机 Agent 桥接**支持 DeepSeek Harness、OpenAI Codex 和 Claude Code。安装步骤见下节。官方 CLI 管理登录和凭据。
- **API** 支持 DeepSeek 的 OpenAI 兼容 Chat Completions、OpenAI Chat Completions、OpenAI Responses 和 Claude Messages。选择格式，保存 HTTPS Base URL 和模型 ID。API Key 用于当次请求。嘉立创需允许外部交互，目标服务需允许所用的客户端访问方式。 [DeepSeek](https://api-docs.deepseek.com/api/create-chat-completion/) · [OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) · [OpenAI Responses](https://developers.openai.com/api/docs/guides/migrate-to-responses) · [Claude Messages](https://platform.claude.com/docs/en/api/messages/create)

扩展先按本地规则列出网表确认过的候选，再把未确认且有高速线索的网络交给已配置的 Agent 补认。API 模式在面板填写本次密钥后补认。连接失败时保留本地识别和仿真结果。AI 整板分配失败时由本地风险规则选通道。旧版独立 ChatGPT 套餐配置读作本地规则，已保存的 API 配置可继续选用。

### 仿真模型库与 AI 补模

v0.8.18 在线库使用扩充目录，支持下载 ESD 和串联 R/C/L。KEMET MLCC 可经同意自动按完整料号查证原厂规格书。使用「查找模型」中的资料读取功能前，请从本版源码重启本机桥接。

在高速信号初筛中展开「通道模型（IBIS / S 参数）」，上传本机文件，绑定 PCB 端点后运行初筛。模型仅在当前信号和窗口使用。R、C、L 串联标称值补模需用本版桥接。 [模型覆盖和限制](MODEL-CATALOG.md)

- **高级 → PCB信号仿真 → 仿真模型库**提供内置、本机、在线和缺失候选四个页签。按料号、厂家或封装搜索，查看参数、引脚、原厂资料和验证状态。本机页支持导入、导出和预览投稿，在线页可把审核过的模型下载到本机。仿真优先使用内置、本机和已缓存的在线目录。
- 在「SI 信号完整性 → 接口仿真」报告的「器件模型」中查看缺项，选择兼容模型重算当前通道，或点击「查找模型…」与「同意联网，使用 AI 补模」。扩展仅把厂商、料号、焊盘编号和原厂表格片段提供给所选 AI，核对封装、引脚、参数和来源后由你确认保存。同料号、封装和接法可离线复用。
- 补模前安装 Poppler，将 `pdftotext` 加到 PATH，终端运行 `pdftotext -v` 检查。也可设置 `PCB_PDFTOTEXT_BIN` 指向可执行文件。使用此版本源码启动 `npm run agent:bridge` 并允许扩展外部交互。选择已配置的本机 Agent，或为本次 API 请求填写密钥。无法自动定位原厂 PDF 时，可以粘贴官方 PDF 地址。 [模型和来源](MODEL-CATALOG.md) · [Poppler](https://poppler.freedesktop.org/)
- 投稿前核对公开预览，在 GitHub 手动提交 Issue，再回扩展填编号。状态根据真实 Issue 和审核后进入在线目录的记录显示。在线目录的构建与部署说明见 [模型目录](MODEL-CATALOG.md#目录构建与投稿--catalog-build-and-submissions)。

扩展记住各格式的地址和模型，密钥仅用于当前请求。嘉立创扩展需允许外部交互，目标服务也要支持跨域。不同 AI 模型负责文字解读，阻抗、眼图和工程初筛由板内求解器计算。

#### 在嘉立创扩展里使用本机 Agent

1. 在 Windows x64 上，安装并在官方工具中登录或配置要用的 CLI。DSH 使用官方 `headless`，通过临时配置启用官方凭据读取，并固定走 DeepSeek 账号模型通道。 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/bundle/headless) · [Codex](https://learn.chatgpt.com/docs/developer-commands?surface=cli) · [Claude Code](https://code.claude.com/docs/en/cli-reference)
2. 在「AI 模型设置 → 本机 Agent 桥接」选择目标 Agent，保存并运行内置助手安装器。确认后随用户登录启动。若旧版仍运行请注销并重新登录 Windows。启用扩展外部交互。
3. 在「本机 Agent 桥接」选择 Agent，点「重新检测」查看 CLI 版本和可核对的登录状态。可填写 CLI 支持的模型 ID，再点「保存并使用」。「测试模型」会发一条短请求并消耗用量。界面显示能核对的计费渠道，实际额度以官方工具为准。

如未找到 CLI，可将 `PCB_CODEX_BIN`、`PCB_CLAUDE_BIN` 或 `PCB_DSH_BIN` 设为对应官方命令的绝对路径，再运行助手安装脚本或重启桥接。DSH 桌面版可指向其安装目录中的 `resources/runtime/cli/bin/dsh.cmd`。助手监听本机回环地址。

### 桌面 Codex 接入

1. 在 ChatGPT 桌面 App 用你的 **ChatGPT Plus** 账号登录，进入 Codex 并打开本仓库的**本地文件夹**。项目里的 `AGENTS.md` 说明了读板、识别和仿真的步骤。账号验证和模型用量由 Codex 处理。 [桌面端使用](https://learn.chatgpt.com/docs/app) · [ChatGPT 账号登录](https://learn.chatgpt.com/docs/auth)
2. 在同一台电脑打开嘉立创 EDA 专业版，切到要测的 PCB 页。首次准备项目时，运行 `npm ci` 和 `npm run build:cli`，生成 `dist/pcb-signal-cli.js`。这条构建命令只生成 CLI 脚本。Windows PowerShell 可以用 `npm.cmd`。
3. 在桌面 Codex 的本地会话里发一句「用嘉立创官方 CLI 读取我当前打开的 PCB，识别已布线的高速信号，做 HDMI 整口和 USB 2.0 的分档初筛，逐档说明预计能不能用。」

Codex 会先从 CLI 读取已布线网名和器件引脚关系，用当前会话的模型识别接口，再把选中的网络交给 CLI 核对并计算。调用保持只读。扩展面板里的「AI 模型」配置可独立使用。

此前在 Windows 和嘉立创 EDA 专业版 4.1.128 上验证过这条路径，参考 PCB 有 54 条高速信号或通道通过核对。v0.9.5 新增的 FRL 与 microSD 使用测试版图验证 CLI 和打包面板。

### 官方 CLI 调用

下例适用于 PowerShell。把 `SESSION_ID` 换成 `session list` 返回的会话，把 `USB5` 换成 `pairs` 返回的接口位号。若可执行文件未加入 PATH，用安装路径调用。国际版用 `easyeda-pro`。

```powershell
lceda-pro doctor | Out-String
lceda-pro session list | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"pairs"}' | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"analyze","connector":"USB5","lane":"ALL","mode":{"resolution":"4k","refreshHz":60}}' --timeout 45000 | Out-String
```

`lane` 可选 `CLK`、`D0`、`D1`、`D2` 或 `ALL`。省略 `mode` 时使用 1080p60 RGB 8-bit。指定 `"mode":"ALL"` 时返回常用档位及每档的通道结果。单档也可以用对象指定 `color`（`rgb` 或 `y420`）、`depth`（8、10 或 12）或手填 `pixelClockMHz`。单对、单档分析可加 `"plotData":true` 获得阻抗曲线、扫频和眼图采样。 [HDMI 档位 ID](src/hdmi-mode.mjs)

FRL 和 microSD 也可直接从官方 CLI 调用。将 `USB5` 和 `J8` 换成 `pairs` 和 `sd-buses` 返回的位号，再传入对应的 `board.id`。FRL 可使用 `L0`–`L3` 或 `ALL`，档位对象如 `{"frl":"frl5"}`。microSD 可选 `spi`、`sd1`、`sd4`，档位 ID 见 [microSD 速率预设](src/microsd-profile.mjs)。

```powershell
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"analyze","boardId":"BOARD_ID","connector":"USB5","transport":"frl","lane":"ALL","mode":"ALL"}' --timeout 120000 | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"sd-buses"}' | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"analyze-sd","boardId":"BOARD_ID","connector":"J8","bus":"sd4","mode":"ALL"}' --timeout 120000 | Out-String
```

存储总线用 `{"operation":"memory-buses"}` 列出分组。整组基础初筛用 `{"operation":"analyze-memory","boardId":"BOARD_ID","group":"sram:U1:U3"}`，其中 `group` 取上一步返回的 ID。单线可用 `analyze-signal`，协议为 `sram`、`spiflash` 或 `generic`，基础模式 ID 是 `edge`。复杂分叉即使缺终端模型，也能先报告可确认的几何与时延。实际速度需要控制器配置和器件时序。 [ISSI 引脚表](https://www.issi.com/WW/pdf/62-65WV51216EALL-BLL.pdf#page=2) · [Winbond 资料](https://www.winbond.com/hq/support/documentation/?__locale=en&category=%2F.categories%2Fresources%2Fdatasheet%2F&pno=W25Q128JVSIQ)

其他高速接口使用下面两个只读操作。用 `signals` 返回的 `protocol`、`id` 以及可选的档位 ID 构建第二条命令。加 `"plotData":true` 可返回图表数据。

```powershell
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"signals","protocol":"usb2"}' | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"analyze-signal","protocol":"usb2","signal":"USB3_HOST1_DP","mode":"high"}' --timeout 45000 | Out-String
```

HDMI 与其他接口都支持 `"mode":"ALL"`，返回 `modes[]`。单档响应包含 `decision`（`works`、`fails`、`conditional` 或 `unknown`）、`verdict`、`conditions` 和 `limits`，HDMI 的分路线条件在 `channels[]` 内。运行整口多档可提高 `--timeout` 至 120000。

使用 `{"operation":"inventory"}` 可只读导出已布线的网名与引脚关系，CLI 不会把这些数据发给模型。面板内的 AI 识别另行使用「AI 模型」配置。

桌面 Codex 先读取网络清单，再用识别出的原始网名调用核对及分档仿真。用 `inventory` 返回的 `board.id` 替换 `BOARD_ID`，把示例网名替换成板上的实际网名。核对结果返回通过的 `candidates` 和未通过的数量 `skipped`。HDMI 使用核对结果中的 `pair.connector` 和 `pair.lane` 调用 `analyze`，用 `"lane":"ALL"` 判断整口。核对和初筛使用同一个 `boardId`，切换 PCB 后先重新读取。

```powershell
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"inventory"}' | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"verify-signals","boardId":"BOARD_ID","signals":[["usb2","USB_D_P","USB_D_N","data"]]}' | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"analyze-signal","boardId":"BOARD_ID","selection":["usb2","USB_D_P","USB_D_N","data"],"mode":"ALL"}' --timeout 120000 | Out-String
```

### 复现验证

`npm test` 可离线复核 AI 识别格式、手动录入、偏心焊盘、过孔连接、回流开口、ESD 电容和 RGMII 绑带。要复核自己的 PCB，先「重新读取 PCB」，再选一条信号比较档位，最后按需手动补充。版本变更与验证范围见 [版本记录](CHANGELOG.md)。

支持本地 MCP 的桌面端可把**嘉立创官方 CLI**作为 MCP 服务。把 `command` 改为本机 EDA 可执行文件路径，项目根目录下生成的 `dist/pcb-signal-cli.js` 也建议使用绝对路径传给 `invoke`。国际版将 `lceda-pro` 换成 `easyeda-pro`。 [嘉立创官方 CLI 文档](https://prodocs.lceda.cn/cn/api/guide/cli.html)

```json
{
  "mcpServers": {
    "jlceda-pro": {
      "command": "C:/path/to/lceda-pro.exe",
      "args": ["--mcp", "stdio"]
    }
  }
}
```

## English

A JLCEDA Pro extension for board-only high-speed signal screening.

### Prerequisites and installation

- **Install an existing `.eext`**. JLCEDA Pro 4.1.105 through 4.x with the target PCB open. The live CLI was checked on 4.1.128. Older builds must expose the required PCB APIs for netlists, arcs, and stackups.
- **Full build**. Windows x64, .NET Framework csc, npm and Node.js 24.14.1 win-x64 (or set PCB_NODE_X64 to that executable). Offline use requires no Node installation.
- **Offline screening**. Import the extension to use board rules and the built-in CPU solver. Manual signal entry is available in the screening panel.
- **Remote AI**. Save the HTTPS API URL, format, and model ID in **AI 模型**. Confirm the destination and enter a key when running recognition. With a blank key, board rules continue to identify signals.
- **AI part completion**. Install Poppler's `pdftotext`, run this version's local bridge, and configure a hosted AI model. Built-in, local, and reviewed catalog records load without Poppler.
- **Codex desktop integration**. Sign in with an eligible ChatGPT account, such as ChatGPT Plus, and open the local project folder in Codex. Install JLCEDA Pro with the official CLI and check the connection with `lceda-pro doctor`.

PCB screening requires actual routed copper, reference pours, and the board stackup parameters.

```bash
npm ci
npm run build
```

In JLCEDA Pro, open **Advanced → Extension Manager → Import**. Import `插件输出目录/pcb-differential-assistant_v*.eext` and enable it. Open a PCB, then choose **Advanced → PCB信号仿真 → SI 信号完整性 → 接口仿真**. If v0.3.0 prevents the Extension Manager from opening, use the official recovery instructions before importing the update. [EasyEDA Pro error handling](https://prodocs.lceda.cn/en/api/guide/error-handling.html)

[Download v1.0 public beta](https://github.com/Durnksoul/eda-interface-check/releases/tag/v1.0) · [Validation](SIMULATION-VALIDATION.md) · [Changelog](CHANGELOG.md)

**PI 电源完整性** starts with local board screening. Verify load current and source/load pads, include ground terminals for a complete loop and specify a step and parasitics for PDN. Review risk locations and export JSON. Datasheet current excludes external loads.

### Whole-board simulation report

Open the target PCB and select **Advanced → PCB信号仿真 → SI 信号完整性 → 整板分析**. The first pass lists routed named signals, including low-speed nets. Power and reference nets are counted separately. Select how many channels to simulate in depth and whether to run all modes. Inspect per-net measurements, missing inputs, risk coordinates and optimization scenarios. The panel can zoom directly to the location of each finding, hide the report while you inspect the canvas, and export Markdown or JSON.

Use **AI 模型设置** to select the existing Codex CLI sign-in through the local bridge or use **配置 AI 模型** to configure OpenAI Chat Completions or Responses, or Claude. The report shows the selected model, how many suggestions were used, and whether the queue changed. It sends numeric feature rows with anonymous channel IDs. The solver and offline priorities run locally and protect high-risk jobs. The report uses centered stripline where the stack and reference copper support it, and estimates near-end coupling for supported same-layer pairs. Width, spacing and return-path suggestions are scenario comparisons. Terminal loading, slew rates and operating conditions remain important when interpreting a generic net.

The official CLI operation is `board-report`. Pass the current `boardId` from `inventory`. Use `maxChannels: 0` for first-pass geometry, `allModes: true` for all modes on chosen channels, or `summaryOnly: true` for compact output.

### CPU simulation and hardware requirements

The bundled numerical solver runs locally on the **CPU**. It estimates impedance from the PCB geometry and stackup, then uses segmented transmission lines and equivalent models for vias, reference-plane gaps, and supported components to calculate insertion loss, reflection, and normalized eye diagrams. USB 2.0 split-and-rejoin networks use nodal admittance analysis. These calculations support board-level engineering screening. [Channel and eye solver](src/hdmi-channel.mjs) · [USB 2.0 branch solver](src/usb2-network.mjs)

USB 2.0 High Speed extracts power pours, standalone copper fills, traces, pads and vias. The calculated transition return impedance contributes to the eye diagrams for both orientations. Nearby copper and backing layers are estimated from their board geometry. The report identifies missing inputs that still affect the verdict. [Return-path models](MODEL-CATALOG.md#usb-20-回流证据--usb-20-return-path-evidence)

A channel solve runs mainly on one JavaScript thread. A preset comparison repeats the calculation for each preset, so prioritize single-core performance for shorter solve times. More cores help when JLCEDA Pro, a browser, and other applications are open together. A dedicated GPU is optional for the solver, and graphics hardware should be chosen to suit JLCEDA Pro rendering. The numerical calculations can run offline. [Preset comparison code](src/signal-app.mjs) · [Official JLCEDA Pro hardware guidance](https://prodocs.lceda.cn/cn/faq/others/)

These project recommendations cover a Windows desktop installation. The suggested minimum is for smaller boards and one channel at one preset. The recommended tier is for frequent preset comparisons and full-port checks. Runtime depends on board geometry, presets, transmit directions, and branch complexity.

| Item | Suggested minimum | Recommended |
| --- | --- | --- |
| OS | 64-bit Windows 10 or 11. See the installation section for the required JLCEDA Pro version | 64-bit Windows 11 |
| CPU | Quad-core desktop class, such as Intel Core i3-12100. AMD Ryzen 5 5600G is an AM4 example | Intel Core i5-12400 or AMD Ryzen 5 7600 for desktops. AMD Ryzen 5 7640HS for laptops. A comparable or faster processor is also suitable |
| RAM | 8 GB for smaller boards and single presets | 16 GB, or 32 GB for larger boards with several applications open |
| Graphics | Integrated graphics and drivers that can render PCBs in JLCEDA Pro, such as the integrated graphics on the listed CPUs | Integrated graphics for routine use. Choose a dedicated GPU according to JLCEDA Pro canvas rendering needs |
| Storage | 128 GB system SSD, with room for projects, caches, and exports | 512 GB SSD if the OS and projects share one drive |

**Ryzen 5 7600 with 16 GB RAM** is the suggested desktop starting point for a new build. An existing **Core i5-12400 with 16 GB** is in the recommended tier. These are configuration examples. Comparative timings for the same PCB and presets on these CPUs are pending. [Intel i3-12100](https://www.intel.com/content/www/us/en/products/sku/134584/intel-core-i312100-processor-12m-cache-up-to-4-30-ghz/specifications.html) · [Intel i5-12400](https://www.intel.com/content/www/us/en/products/sku/134586/intel-core-i512400-processor-18m-cache-up-to-4-40-ghz/specifications.html) · [AMD Ryzen 5 5600G](https://www.amd.com/en/support/downloads/drivers.html/processors/ryzen/ryzen-5000-series/amd-ryzen-5-5600g.html) · [AMD Ryzen 5 7600](https://www.amd.com/en/products/processors/desktops/ryzen/7000-series/amd-ryzen-5-7600.html) · [AMD Ryzen 5 7640HS](https://www.amd.com/en/products/processors/laptop/ryzen/7000-series/amd-ryzen-5-7640hs.html)

Hosted AI performs signal recognition and explains results. The table covers JLCEDA Pro and the bundled CPU solver.

### Features and limits

| Feature | Use |
| --- | --- |
| High-speed signal screening | The selector lists routed signals detected by the selected AI and checked against the active PCB netlist, plus manually added signals. Screen a chosen preset or use the comparison table for all presets. |
| HDMI timing | Select TMDS for video timings or FRL1–FRL6 for HDMI 2.1 links. Screen a pair, the whole Type A port, or compare presets. |
| microSD | Discover sockets by pin assignments and screen individual signals or the whole SPI, native 1-bit, or native 4-bit bus. |
| Memory and unclassified nets | Verified SRAM and serial flash pin maps group routed signals by host and memory. Basic screening retains impedance, return coverage, off-path copper and point-to-point delay. Each rejected AI candidate shows its validation reason. |
| SPICE export | Export a `.cir` deck for a lossless AC cross-check in LTspice or ngspice. |

Reports distinguish “expected to work,” “expected not to work,” “expected to work under the listed conditions,” and “insufficient data.” Results screen the PCB channel. Actual performance depends on the transmitter, receiver, cable, and crosstalk. The extension bundles its numerical solver. [Microstrip model](https://qucs.sourceforge.net/tech/node75.html) · [TI edge-coupled microstrip approximation](https://www.ti.com/lit/ug/snla188/snla188.pdf#page=27)

- **Display modes**. The default is 1080p60 RGB 8-bit. Resolution presets include 720p, 1080p, 1440p, ultrawide, 4K, 5K, and 8K. Choose a common refresh rate or enter your own. Choose RGB / 4:4:4 or YCbCr 4:2:0 and 8-, 10-, or 12-bit depth. Both endpoints and the EDID must support 4:2:0.
- **Timing**. Standard CTA modes use nominal pixel clocks. Other combinations use a CVT-RBv2 estimate. An EDID pixel clock can override the estimate. The selected timing determines TMDS rate, clock, and Nyquist frequency. Assumed source edges scale with the unit interval.
- **Bandwidth limits**. Above a 340 MHz TMDS character rate, the endpoints need SCDC and scrambling. TMDS eye estimation covers character rates up to 600 MHz. Modes above that limit are marked for a separate FRL assessment or a different color format or depth. [AMD HDMI clocking](https://docs.amd.com/r/en-US/pg236-v-hdmi-rx-ss/Clocking) · [HDMI bandwidth overview](https://www.hdmi.org/spec2sub/res-bandwidth)

**Other interfaces and presets** include USB 2.0 LS/FS/HS, USB 3.x 5/10 Gb/s per lane and dual-lane presets, SATA 1.5/3/6 Gb/s, MIPI CSI/DSI D-PHY at 0.5–9 Gb/s per lane, 7:1 panel LVDS at 25–148.5 MHz pixel clocks, DP/eDP RBR–UHBR20, PCIe Gen 1–5, and Ethernet MDI and RGMII at 10/100/1000 Mb/s. See [the preset definitions and CLI IDs](src/signal-modes.mjs).

**Model coverage**. The solver follows outer-layer lines, arcs, pads, and through vias. It models series resistors and coupling capacitors, open stubs, simple loaded branches, and RCLAMP0524P, RClamp0524PA (C40960), 0402ESDA-05N, and ESD5344D protection devices. It samples return-plane openings and estimates via parasitics. HDMI screening displays calculated metrics alongside the missing models or geometry and the conditions that affect the verdict. [RClamp0524PA data sheet](https://datasheet.lcsc.com/lcsc/1809200030_SEMTECH-RClamp0524PATCT_C40960.pdf#page=2)

**Link conditions**. USB 2.0 is screened in both directions. USB 3.x Gen 1 includes a reference equalizer sensitivity case. D-PHY covers HS signaling and applies the 1 Gb/s per lane limit when it sees a GM8775C endpoint. Ethernet MDI results cover the selected copper segment. RGMII lists detected RTL8211F delay straps and the remaining firmware and setup/hold checks. PHY reference clock presets cover 25 and 125 MHz. [USB-IF reference equalizer](https://www.usb.org/sites/default/files/USB_Superspeed_Equalizer_Design_Guidelines_2011-06-10.pdf#page=9) · [TI RGMII timing](https://www.ti.com/lit/an/snla243/snla243.pdf)

**USB 2.0 stubs on USB-C**. The extension automatically recognizes the port from A6/B6 and A7/B7 pin continuity, including generic `D+` and `D-` net names. Each preset checks both plug orientations and both transmit directions. The unused contacts form open stubs with pad capacitance and any through vias. Use the orientation selector to view each simulated eye, impedance profile, and frequency response. The configured AI still reviews unresolved candidates. Manual entry remains available for recovery. [TI USB Type-C layout reference](https://www.ti.com/lit/an/slla459/slla459.pdf)

**USB 2.0 return-path screening**. The solver uses the fastest edge for each preset and estimates the round-trip delay through the main traces, vias, and longest stub. Low Speed and Full Speed can receive a conditional verdict if that delay is at most 10% of the fastest edge and both cases meet the board-level eye, loss, and skew thresholds. A typical sensitivity case assumes adjacent power copper can act as an AC reference. The conservative case retains a return detour. Netlist evidence reports direct decoupling, protection parts, and bypass paths through fuses or magnetic components. The high-frequency impedance of those paths requires separate verification. High Speed remains undetermined if that return path cannot be verified. The 10% limit is an engineering screening heuristic. [USB 2.0 Specification](https://www.usb.org/document-library/usb-20-specification) · [TI return paths at layer changes](https://www.ti.com/lit/an/slla284g/slla284g.pdf#page=17)

**USB 2.0 High Speed return evidence**. The report uses actual signal-via and power-pad coordinates to calculate geometric path and propagation lower bounds. It samples same-net copper along the straight projection. The supported BORN TVS shows ideal capacitance reactance, and the supported BHFUSE PTC shows its published DC resistance parameters and downstream nominal bypass capacitance. The impedance of a remote loop still requires distributed modeling or measurement. [BORN TVS parameters](https://jlcpcb.com/partdetail/BORN-BDFN2C051V/C152024) · [BHFUSE BSMD0805 parameters](https://datasheet.lcsc.com/datasheet/pdf/37ba15b8f21d7cb6355030343da3669a.pdf#page=2)

**HDMI FRL** models raw link rates of 9–48 Gb/s. Four-lane modes repurpose the TMDS clock pair for lane 3. The report shows impedance, insertion loss, estimated eyes without equalization, and lane-to-lane propagation spread. Actual operation requires compatible endpoints and cable, successful link training, and appropriate receiver equalization. [FRL rates and lane counts](https://www.synopsys.com/verification/verification-ip/display/hdmi.html)

**microSD** covers SPI initialization at 400 kHz and SPI operation at 12.5 or 25 MHz. Native SD includes Default Speed and High Speed. Four-bit SD also offers UHS-I modes through SDR104. The report checks required wires, estimates clock harmonic loss, CMD/DAT eyes and flight-time differences, and surfaces relevant I/O-voltage and host/card timing conditions. [SD Association bus speeds](https://www.sdcard.org/developers/sd-standard-overview/bus-speed-default-speed-high-speed-uhs-sd-express/)

### AI models

Open **Advanced → PCB信号仿真 → AI 模型设置** and choose a connection method.

- **Local Agent Bridge** supports DeepSeek Harness, OpenAI Codex, and Claude Code. Each official CLI manages its own authentication.
- **API** supports DeepSeek's OpenAI-compatible Chat Completions, OpenAI Chat Completions and Responses, and Claude Messages. Save the HTTPS Base URL, protocol, and model ID. Enter an API key for the current request. [DeepSeek](https://api-docs.deepseek.com/api/create-chat-completion/) · [OpenAI Responses](https://developers.openai.com/api/docs/guides/migrate-to-responses) · [Claude Messages](https://platform.claude.com/docs/en/api/messages/create)

Local rules verify routed candidates first. AI can review unresolved nets, rank channels for deeper analysis, explain results, or extract part values from public documentation. Failed AI calls leave local results available. An old standalone ChatGPT-plan selection loads in rules-only mode. Existing API profiles remain available.

### Simulation model library and AI part completion

v0.8.18 and later use the expanded feed with ESD and nominal series R/C/L downloads. KEMET MLCC documentation can be checked by full part number after approval. Restart the bridge from this version before using document lookup.

In the screening panel, open **通道模型（IBIS / S 参数）**. Select local files and the PCB terminal before running a simulation. The mapping applies to the current signal and window. Restart the bridge from this version for series R/C/L completion. [Coverage and limitations](MODEL-CATALOG.md)

- Open **Advanced → PCB信号仿真 → 仿真模型库**. Search the Built-in, Local, Online and Missing Candidates tabs by manufacturer, part number or package. The library supports JSON import and export, local download of reviewed records, and submission previews. The solver looks at built-in, local and cached reviewed records in that order.
- Open **器件模型** in the screening report to choose a compatible model for the current run or approve an online lookup. The extension sends the manufacturer, part number, pad numbers and public data-sheet excerpts to the selected AI. It checks the package, pin assignment, values and source pages. After confirmation, it saves the model locally and reruns the channel. The same part, package and pin assignment can reuse it offline.
- For AI completion, add Poppler's `pdftotext` to PATH and run `pdftotext -v`, or point `PCB_PDFTOTEXT_BIN` to the executable. Start the included bridge or run `npm run agent:bridge` from source and enable external interaction in JLCEDA. Use a configured local Agent or provide an API key for the current request. You can paste a direct official PDF URL if automatic lookup fails. [Model catalog](MODEL-CATALOG.md) · [Poppler](https://poppler.freedesktop.org/)
- To contribute a model, review the draft and submit it on GitHub, then enter the resulting Issue number in the library. Issue verification and inclusion in the reviewed catalog drive the status. [Catalog build and submissions](MODEL-CATALOG.md#目录构建与投稿--catalog-build-and-submissions)

#### Use a local Agent inside JLCEDA

1. On Windows x64, install your chosen official CLI. Sign in or configure it using its own tools. DeepSeek Harness uses headless with an invocation-only overlay that enables its credential service and selects the DeepSeek account route. [DSH headless](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/bundle/headless) · [Codex](https://learn.chatgpt.com/docs/developer-commands?surface=cli) · [Claude Code](https://code.claude.com/docs/en/cli-reference)
2. Save and run the bundled installer in AI settings on Windows x64. Enable external interaction. Sign out and back in if the old helper is still running.
3. Choose an Agent. **Detect again** shows CLI availability and supported authentication status. Save a model ID or use the default. **Test model** sends a short request and can consume usage.

Set `PCB_CODEX_BIN`, `PCB_CLAUDE_BIN`, or `PCB_DSH_BIN` to the absolute official CLI path before installing the helper or restarting the bridge. A DSH desktop installation can use its bundled `resources/runtime/cli/bin/dsh.cmd`.

### Use Codex on the desktop with the official JLCEDA CLI

1. Sign in to the ChatGPT desktop app with your ChatGPT Plus account. Open this repository as a local folder in Codex. The project guidance in `AGENTS.md` describes how to read the board, identify signals, and screen presets. [Desktop app](https://learn.chatgpt.com/docs/app) · [Sign in with ChatGPT](https://learn.chatgpt.com/docs/auth)
2. Open the target board in JLCEDA Pro on the same computer. Run `npm ci` and `npm run build:cli` in the project folder to generate `dist/pcb-signal-cli.js`.
3. Ask the local Codex session to identify the routed high-speed signals on the active PCB and compare the HDMI and USB 2.0 presets. Codex uses the model in the current signed-in session. The official CLI reads the board, verifies the proposed nets, and runs the solver.

An earlier build exercised the workflow on Windows with JLCEDA Pro 4.1.128. It verified 54 signal candidates on the reference board. v0.9.5 checks the new FRL and microSD functions using layout fixtures through the CLI and packaged panel.

### Official CLI commands

Keep JLCEDA Pro open on the target PCB. Pass `dist/pcb-signal-cli.js` to the official CLI using `invoke --code-file`. Replace `SESSION_ID` with an ID from `session list` and use the connector reference returned by the `pairs` operation. These examples use PowerShell.

```powershell
lceda-pro doctor | Out-String
lceda-pro session list | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"pairs"}' | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"analyze","connector":"USB5","lane":"ALL","mode":{"resolution":"4k","refreshHz":60}}' --timeout 45000 | Out-String
```

Valid lanes are `CLK`, `D0`, `D1`, `D2`, and `ALL`. Omitting `mode` selects 1080p60 RGB 8-bit. Use `mode.color` (`rgb` or `y420`), `mode.depth` (8, 10, or 12), and optionally `mode.pixelClockMHz`. See [the available resolution IDs](src/hdmi-mode.mjs). Add `"plotData":true` to a single-lane request for sampled eye, impedance, and sweep data. The JSON summary includes `mode`, `decision`, `channels`, and `scope`. Both operations are read-only.

For FRL, set `transport` to `frl` and choose `mode: "ALL"` or a preset such as `mode: {"frl":"frl3"}`. Use `lane: "ALL"` for the port or `L0` through `L3` for a single lane. For microSD, run `sd-buses` to find the socket, then call `analyze-sd` with its `boardId`, `connector`, `bus` (`spi`, `sd1`, or `sd4`) and `mode`. The Chinese section includes runnable PowerShell examples.

For memory buses, use `memory-buses` and `analyze-memory` as shown above. Basic per-wire screening also accepts `sram`, `spiflash`, and `generic` with the `edge` mode. The geometry report keeps actual protocol timing and endpoint models as outstanding inputs. USB 2.0 presets are restricted by verified endpoints, including the STM32F407 OTG_FS connection.

For other interfaces, use the two read-only commands in the Chinese section. Pass the `protocol` and `id` returned by `signals` as `protocol` and `signal` to `analyze-signal`. Use `"mode":"ALL"` with either HDMI `analyze` or `analyze-signal` to obtain a preset list under `modes`. Single-mode responses include a decision and applicable conditions or data limits. HDMI reports lane-specific conditions inside `channels`.

For selections proposed by Codex, call `inventory`, then pass the returned `board.id` as `boardId` to `verify-signals` and `analyze-signal`. The latter accepts `selection` as a four-item array with the protocol, positive or single net name, negative net name or `null`, and the signal role. Use exact net names from the inventory. See the PowerShell examples in the Chinese section.

Run `npm test` for offline recognition, geometry, ESD, return-path, RGMII, HDMI FRL, and microSD checks. See the [changelog](CHANGELOG.md) for the scope of live validation.

For an AI desktop client that supports local MCP servers, use the **official JLCEDA CLI** with the JSON configuration above. Set `command` to the installed executable and use an absolute path to the built script when calling `invoke`. International clients use `easyeda-pro`. [Official CLI documentation](https://prodocs.lceda.cn/en/api/guide/cli.html)
