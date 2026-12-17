# PCB信号仿真 · PCB Signal Simulator

[中文](#中文) · [English](#english) · [版本记录 / Changelog](CHANGELOG.md)

`#嘉立创EDA AI生态热身赛`

[目标验收表](ACCEPTANCE.md) · [仿真开发时间线](DEVELOPMENT.md)

> **本项目的代码、文档与仿真模型均由 AI 生成，仅供参考。**
>
> **All code, documentation, and simulation models in this project are AI-generated and provided for reference only.**

## 中文

适用于嘉立创 EDA 专业版的高速信号板内初筛扩展。公开版本 v0.8 提供 v0.8.18 的嘉立创安装包。 [下载公开版](https://github.com/Durnksoul/eda-interface-check/releases/tag/v0.8)

工具生态赛道参赛准备稿对应 PCB 信号仿真 v0.8.5。重点展示 PCB 网表识别、USB-C 两种插向的通道仿真，以及回流无法确认时如何给出有依据的档位结论。立项资格按主办方核定，早期差分网络助手及仿真功能的开发记录见 [开发时间线](DEVELOPMENT.md)。

### 安装与前置条件

| 使用方式 | 前置条件 |
| --- | --- |
| 直接导入 `.eext` | 嘉立创 EDA **专业版 4.1.105 至 4.x**。已连接到绘有走线的 PCB 编辑页。已通过 CLI 读取的是 4.1.128，较早 4.x 版本需要支持当前网表、圆弧和叠层 API。 |
| 从源码构建 | Node.js 20 或以上版本和 npm。运行下方两条命令。直接导入已构建安装包时无需 Node.js。 |
| 板内规则识别与仿真 | 导入扩展即可离线使用。内置 CPU 求解器计算阻抗、扫频和眼图。 |
| 联网 AI 识别 | 在「AI 模型」中保存支持的 HTTPS Base URL、格式和模型 ID。确认发送时填入有效 API Key。目标服务需支持跨域，嘉立创需允许该扩展外部交互。 |
| 扩展内使用 Codex | 在同一台电脑安装 Node.js 和官方 Codex 程序，用 ChatGPT 账号完成 Codex 登录。启动项目内的本机桥接，然后在扩展中选择「Codex（ChatGPT 账号）」。 |
| 原厂资料补模 | 安装 Poppler 的 `pdftotext` 并运行本版的 `npm run codex:bridge`。通过 AI 提取的器件资料还需配置联网 AI。KEMET 规格书可直接核对。使用内置、本机和在线目录模型无需 Poppler。 |
| 桌面 Codex | 用支持 Codex 的 ChatGPT 账号登录桌面 App，在 Codex 中打开本地项目目录。安装含官方 CLI 的嘉立创 EDA 专业版桌面客户端并打开目标 PCB。具体步骤见下文。 |

阻抗和眼图初筛需要板上实际走线、叠层（铜厚、介质厚度和介电常数）及相应的覆铜数据。扩展内置板内求解器。LTspice 或 ngspice 只用于复核导出的 HDMI SPICE 网表。手动添加和仿真可在无 AI 时使用。

`npm ci` 安装源码构建依赖。PowerShell 若拦截 `npm.ps1`，可用 `npm.cmd`。

```bash
npm ci
npm run build
```

在嘉立创 EDA 中打开 **高级 → 扩展管理器 → 导入**，选择 `插件输出目录/pcb-differential-assistant_v*.eext` 并启用。打开目标 PCB 后，从 **高级 → PCB信号仿真 → 高速信号初筛** 进入。若旧版 v0.3.0 使管理器打不开，按官方说明处理旧扩展后再导入新版。 [嘉立创 EDA 安装](https://prodocs.lceda.cn/cn/api/guide/how-to-install.html) · [错误恢复](https://prodocs.lceda.cn/cn/api/guide/error-handling.html)

按上述命令构建本地测试包。当前输出为 `pcb-differential-assistant_v0.8.18.eext`。 [版本记录](CHANGELOG.md)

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
| 高速信号初筛 | 面板列出 AI 在当前 PCB 识别、并由网表核对过的已布线接口，以及你手动添加的信号。选择信号后可仿真一个档位，或点「比较各档位」逐行查看判断。RGMII 可选单线。 |
| HDMI 档位 | 可分别调分辨率、刷新率和色深。可以逐对初筛、判断整口和比较整口的常用档位；整口使用三条数据差分对及一条时钟差分对。手动添加时选择与 P/N 相符的 Type A 端口。 |
| SPICE 网表导出 | 从 HDMI 结果导出 `.cir`，可在 LTspice 或 ngspice 中复核无损 AC 扫频。 |

报告给出「预计能用」「预计不能用」「满足所列条件时预计能用」或「数据不足，无法判断能否使用」，并显示具体原因。结果是板内估算，整机还受收发器、线缆和串扰影响。安装包含完整的内置求解代码。 [微带模型背景](https://qucs.sourceforge.net/tech/node75.html) · [TI 边耦合微带近似](https://www.ti.com/lit/ug/snla188/snla188.pdf#page=27)

- **档位**。默认 1080p60 RGB 8-bit。分辨率预设覆盖 720p、1080p、1440p、超宽屏、4K、5K 和 8K。刷新率可选常见影视及电竞档位，也可自行输入。颜色格式支持 RGB / 4:4:4、YCbCr 4:2:0 和 8、10、12-bit 色深。4:2:0 需要两端及 EDID 支持。
- **时序**。常见 CTA 档位使用标称像素时钟，其他档位采用 CVT-RBv2 估算。已知 EDID 像素时钟时可手动填入。求解器按所选档位计算 TMDS 时钟、数据速率和奈奎斯特频率，并按位周期缩放假设边沿。
- **带宽边界**。超过 340 MHz 的 TMDS 字符速率要求两端支持 SCDC 和扰码。TMDS 眼图计算限于 600 MHz 及以下。超限档位会提示另评 FRL 或调整色度及位深。 [AMD HDMI 时钟说明](https://docs.amd.com/r/en-US/pg236-v-hdmi-rx-ss/Clocking) · [HDMI 带宽说明](https://www.hdmi.org/spec2sub/res-bandwidth)

**其他接口档位**覆盖 USB 2.0 LS/FS/HS、USB 3.x 5/10 Gb/s 每通道和双通道档、SATA 1.5/3/6 Gb/s、MIPI CSI/DSI D-PHY 0.5–9 Gb/s 每通道、屏用 7:1 LVDS 的 25–148.5 MHz 像素时钟、DP/eDP RBR–UHBR20、PCIe Gen 1–5、以太网 MDI 与 RGMII 的 10/100/1000 Mb/s。完整档位与 CLI ID 见 [速率预设](src/signal-modes.mjs)。[USB-IF USB 3.2](https://usb.org/usb-32-0) · [MIPI D-PHY](https://www.mipi.org/specifications/d-phy) · [VESA DP 档位](https://vesa.org/wp-content/uploads/2019/11/VESA-DP-Tech-Update-2019-Workshop-Japan.pdf#page=17) · [PCI-SIG PCIe 速率](https://pcisig.com/what-bit-rates-does-pcie-50-specification-support-and-how-does-it-compare-prior-pcie-generations)

**计算模型**。按外层直线、圆弧、焊盘形状和贯穿过孔还原实际走线，包含可确认的串阻、隔直电容、开路支线及接电阻、电容或已建模 ESD 的一级支线。回流开口按轨迹采样，用同一参考层到附近地铜的横向距离做典型和保守估算。探查范围为 2.5 mm。过孔按板厚、孔径、避空和最近地过孔建模；避空不全或地过孔超过 3 mm 时列出复核条件。长开口、复杂分支、断线、不对称串联件及未知器件会列明无法判断的原因。

**接口条件**。USB 2.0 检查两个方向。USB 3.x 5 Gb/s 额外给出 USB-IF 参考均衡的敏感度结果；双通道档和更高速档需核对其他通道和收发器。D-PHY 的结果覆盖 HS，识别到 GM8775C 时应用 1 Gb/s/通道上限。以太网 MDI 报告所选铜段的频响，磁性器件和网线需按档位确认。RGMII 按 CMOS 负载估算，报告已识别的 RTL8211F 延时绑带，仍需核对两方向的 MAC/PHY 配置与 setup/hold。PHY 参考时钟可选 25/125 MHz。 [USB-IF 参考均衡](https://www.usb.org/sites/default/files/USB_Superspeed_Equalizer_Design_Guidelines_2011-06-10.pdf#page=9) · [TI RGMII 时序](https://www.ti.com/lit/an/snla243/snla243.pdf)

**USB-C 的 USB 2.0 支线**。A6/B6 同网且 A7/B7 同网时，扩展按实际连接器引脚自动识别，即使网名只有 `D+`、`D-`。每个档位分别计算两个插向及各自的双向眼图指标，另一侧引脚按包含焊盘电容和贯穿过孔的开路支线处理。图表可以切换插向，并显示受走线参考地与支线影响的结果。待确认的信号仍由所选 AI 补认，面板保留手动添加供补救。[TI USB Type-C 布局参考](https://www.ti.com/lit/an/slla459/slla459.pdf)

**USB 2.0 回流初筛**。按档位使用最快发送边沿，并用叠层估计主线、过孔与最长支线的往返时延。1.5 和 12 Mb/s 在估算往返时延不超过最快边沿的 10%，且两种模型的双向眼图、插损和时延差都达到初筛门限时，可以给出有条件判断。连续的电源覆铜只在典型算例中假设为交流参考，保守算例仍按回流绕行估算。网表直连去耦、对地保护件和跨保险丝或磁性器件的去耦只用于列出证据，不能确认路径的高频阻抗。480 Mb/s 在回流无法确认时保留待判断状态。10% 是扩展的工程初筛阈值。[USB 2.0 规范](https://www.usb.org/document-library/usb-20-specification) · [TI 参考层切换与回流](https://www.ti.com/lit/an/slla284g/slla284g.pdf#page=17)

**USB 2.0 高速回流证据**。对可定位的电源参考支路，报告由信号过孔和实际焊盘坐标算出的路径长度及传播时延下界、直线投影的同网覆铜比例。覆盖比例表征投影范围，实际铜路可能绕行或换层。对可识别的 BORN C152024 保护管显示按标称结电容算出的理想容抗，对 BHFUSE C883112 保险丝显示数据表的直流电阻参数和后级并联电容标称值。远端支路作为独立证据展示，整条回流的高频阻抗仍需要分布参数模型或实际测量。[C152024 参数](https://jlcpcb.com/partdetail/BORN-BDFN2C051V/C152024) · [BHFUSE BSMD0805 参数](https://datasheet.lcsc.com/datasheet/pdf/37ba15b8f21d7cb6355030343da3669a.pdf#page=2)

**保护器件**。内置 RCLAMP0524P、RClamp0524PA（C40960）、0402ESDA-05N 和 ESD5344D 的等效电容/寄生模型。RClamp0524PA 的保护负载只加在数据手册列出的输入引脚，配对时使用 0.30 pF 典型值和 0.40 pF 上限。封装电感采用等效估计。HDMI 整口和比较表展示已计算的损耗、阻抗和眼图指标，同时交代影响结论的缺项。 [RClamp0524PA 数据手册](https://datasheet.lcsc.com/lcsc/1809200030_SEMTECH-RClamp0524PATCT_C40960.pdf#page=2) · [0402ESDA-05N](https://www.lcsc.com/product-detail/Diodes-ESD_Bourne-Semicon-Shenzhen-0402ESDA-05N_C316049.html)

### AI 模型

在 **高级 → PCB信号仿真 → AI 模型 → 配置模型与 API…** 可选择 Codex、OpenAI 兼容 Chat Completions、OpenAI Responses、Claude Messages，或「仅用板内规则」。联网 API 格式接受服务商或兼容网关的 HTTPS Base URL，可以读取模型列表，也可以直接填模型 ID。

打开面板或重新读取 PCB 时，先按本地规则列出网表核对过的候选。选定 Codex 后，自动补认只处理选中的未知网络或还有高速信号线索的未知网络。使用其他联网 API 时，在面板确认目标并输入当次 API Key。没有联网配置或密钥留空时，继续使用板内规则。HDMI 结果页可将仿真摘要交给所选联网 AI 解读。

### 仿真模型库与 AI 补模

v0.8.18 在线库使用扩充目录，支持下载 ESD 和串联 R/C/L。KEMET MLCC 可经同意自动按完整料号查证原厂规格书。使用「查找模型」中的资料读取功能前，请从本版源码重启本机桥接。

在高速信号初筛中展开「通道模型（IBIS / S 参数）」，上传本机文件，绑定 PCB 端点后运行初筛。模型仅在当前信号和窗口使用。R、C、L 串联标称值补模需用本版桥接。 [模型覆盖和限制](MODEL-CATALOG.md)

- **高级 → PCB信号仿真 → 仿真模型库**提供内置、本机和在线三个页签。按料号、厂家或封装搜索，查看参数、引脚、原厂资料和验证状态。本机页支持导入、导出和预览投稿，在线页可把审核过的模型下载到本机。仿真优先使用内置、本机和已缓存的在线目录。
- 在「高速信号初筛」报告的「器件模型」中查看缺项，选择兼容模型重算当前通道，或点击「查找模型…」与「同意联网，使用 AI 补模」。扩展仅把厂商、料号、焊盘编号和原厂表格片段提供给所选 AI，核对封装、引脚、参数和来源后由你确认保存。同料号、封装和接法可离线复用。
- 补模前安装 Poppler，将 `pdftotext` 加到 PATH，终端运行 `pdftotext -v` 检查。也可设置 `PCB_PDFTOTEXT_BIN` 指向可执行文件。使用此版本源码启动 `npm run codex:bridge` 并允许扩展外部交互。选 Codex 时需要完成其登录，选 OpenAI 或 Claude 时输入本次请求的 API Key。无法自动定位原厂 PDF 时，可以粘贴官方 PDF 地址。 [模型和来源](MODEL-CATALOG.md) · [Poppler](https://poppler.freedesktop.org/)
- 投稿前核对公开预览，在 GitHub 手动提交 Issue，再回扩展填编号。状态根据真实 Issue 和审核后进入在线目录的记录显示。在线目录的构建与部署说明见 [模型目录](MODEL-CATALOG.md#目录构建与投稿--catalog-build-and-submissions)。

扩展记住各格式的地址和模型，密钥仅用于当前请求。嘉立创扩展需允许外部交互，目标服务也要支持跨域。不同 AI 模型负责文字解读，阻抗、眼图和工程初筛由板内求解器计算。

#### 在嘉立创扩展里使用 Codex

1. 导入 v0.8.0 或后续版本的安装包。在同一台电脑安装 Node.js 20+ 和官方 Codex 程序。在项目目录运行 `npm run codex:bridge`，并保持本机桥接运行。PowerShell 可用 `npm.cmd run codex:bridge`。
2. 在扩展的「AI 模型」里选 **Codex（ChatGPT 账号）**。如果已经用 ChatGPT Plus 登录，点「读取模型列表」检查连接。如果本机官方 Codex 尚未识别登录，点「连接 Codex 账号」，在浏览器完成官方登录。模型可留空使用默认值，或手填账号支持的模型 ID。保存选择。 [Codex 官方登录说明](https://learn.chatgpt.com/docs/auth)
3. 打开当前 PCB 的「高速信号初筛」。面板先列出本地候选，再通过本机桥接把待确认的网名和引脚关系交给 Codex 自动补认，返回结果会再次核对网表。已列出的候选可以直接做分档初筛。HDMI 结果页也可以选择用 Codex 解读仿真摘要。

只测一组走线时，先在 PCB 上选线，再点 **只识别选中的网络**。网名能识别差分对时会自动补上另一侧，其他差分对可同时选中两条线。v0.8.1 的本机桥接会复用相同模型和相同识别输入的有效结果。已确认网名时也可以手动添加，直接用本地求解器比较速率。使用缓存功能时，请在正在进行的识别结束后，用当前项目中的脚本重新启动本机桥接。

本地识别和分档仿真不消耗模型额度。遇到完全没有高速线索的网名，可以先在 PCB 上选线，再打开面板让 Codex 自动核对这组线。更新后的桥接让 Codex 返回确认的候选号及新增项，减少重复输出。

桥接监听在 `127.0.0.1:33784`。账号登录、凭据和用量由官方 Codex 程序处理。若桥接找不到 Codex，可在启动前把 `PCB_CODEX_BIN` 指向官方可执行文件。以下为 PowerShell 示例。

```powershell
$env:PCB_CODEX_BIN = 'C:/path/to/codex.exe'
npm.cmd run codex:bridge
```

### 桌面 Codex 接入

1. 在 ChatGPT 桌面 App 用你的 **ChatGPT Plus** 账号登录，进入 Codex 并打开本仓库的**本地文件夹**。项目里的 `AGENTS.md` 说明了读板、识别和仿真的步骤。账号验证和模型用量由 Codex 处理。 [桌面端使用](https://learn.chatgpt.com/docs/app) · [ChatGPT 账号登录](https://learn.chatgpt.com/docs/auth)
2. 在同一台电脑打开嘉立创 EDA 专业版，切到要测的 PCB 页。首次准备项目时，运行 `npm ci` 和 `npm run build:cli`，生成 `dist/pcb-signal-cli.js`。这条构建命令只生成 CLI 脚本。Windows PowerShell 可以用 `npm.cmd`。
3. 在桌面 Codex 的本地会话里发一句「用嘉立创官方 CLI 读取我当前打开的 PCB，识别已布线的高速信号，做 HDMI 整口和 USB 2.0 的分档初筛，逐档说明预计能不能用。」

Codex 会先从 CLI 读取已布线网名和器件引脚关系，用当前会话的模型识别接口，再把选中的网络交给 CLI 核对并计算。调用保持只读。扩展面板里的「AI 模型」配置可独立使用。

本版在 Windows 和嘉立创 EDA 专业版 4.1.128 上验证了这条路径。当前 PCB 有 54 条高速信号或通道通过核对。测试包含 HDMI 整口以及其他选定信号的多档初筛。

### 官方 CLI 调用

下例适用于 PowerShell。把 `SESSION_ID` 换成 `session list` 返回的会话，把 `USB5` 换成 `pairs` 返回的接口位号。若可执行文件未加入 PATH，用安装路径调用。国际版用 `easyeda-pro`。

```powershell
lceda-pro doctor | Out-String
lceda-pro session list | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"pairs"}' | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"analyze","connector":"USB5","lane":"ALL","mode":{"resolution":"4k","refreshHz":60}}' --timeout 45000 | Out-String
```

`lane` 可选 `CLK`、`D0`、`D1`、`D2` 或 `ALL`。省略 `mode` 时使用 1080p60 RGB 8-bit。指定 `"mode":"ALL"` 时返回常用档位及每档的通道结果。单档也可以用对象指定 `color`（`rgb` 或 `y420`）、`depth`（8、10 或 12）或手填 `pixelClockMHz`。单对、单档分析可加 `"plotData":true` 获得阻抗曲线、扫频和眼图采样。 [HDMI 档位 ID](src/hdmi-mode.mjs)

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
- **Build from source**. Node.js 20+ and npm. The installed extension includes its numerical solver. LTspice or ngspice is optional for checking exported HDMI decks.
- **Offline screening**. Import the extension to use board rules and the built-in CPU solver. Manual signal entry is available in the screening panel.
- **Remote AI**. Save the HTTPS API URL, format, and model ID in **AI 模型**. Confirm the destination and enter a key when running recognition. With a blank key, board rules continue to identify signals.
- **AI part completion**. Install Poppler's `pdftotext`, run this version's local bridge, and configure a hosted AI model. Built-in, local, and reviewed catalog records load without Poppler.
- **Codex desktop integration**. Sign in with an eligible ChatGPT account, such as ChatGPT Plus, and open the local project folder in Codex. Install JLCEDA Pro with the official CLI and check the connection with `lceda-pro doctor`.

PCB screening requires actual routed copper, reference pours, and the board stackup parameters.

```bash
npm ci
npm run build
```

In JLCEDA Pro, open **Advanced → Extension Manager → Import**. Import `插件输出目录/pcb-differential-assistant_v*.eext` and enable it. Open a PCB, then choose **Advanced → PCB信号仿真 → 高速信号初筛**. If v0.3.0 prevents the Extension Manager from opening, use the official recovery instructions before importing the update. [EasyEDA Pro error handling](https://prodocs.lceda.cn/en/api/guide/error-handling.html)

The v0.8 public release includes the v0.8.18 EasyEDA extension package. The commands above build the same extension version from source. [Download the public release](https://github.com/Durnksoul/eda-interface-check/releases/tag/v0.8) · [Reproduction and results](MODEL-VERIFICATION.md) · [Acceptance](ACCEPTANCE.md) · [Development history](DEVELOPMENT.md) · [Changelog](CHANGELOG.md)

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
| HDMI timing | Change resolution, refresh rate, and color depth. Screen a pair, the whole Type A port, or compare the port across common presets. |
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

### AI models

Open **Advanced → PCB信号仿真 → AI 模型 → 配置模型与 API…**. Choose Codex, OpenAI-compatible Chat Completions, OpenAI Responses, Claude Messages, or board rules only. For an API provider, enter its HTTPS Base URL and a model ID. Enter a key to fetch the model list if supported.

The panel lists rule-based results first. When configured, Codex reviews unresolved high-speed candidates. For the other API formats, confirm the destination and enter a key for the current request. Recognition uses routed net names, component references, abbreviated part details and pin connections. Board rules continue to work with a blank key or no AI configuration.

The extension saves base URLs and model IDs by format. HDMI result interpretation submits the screening verdict and summary numbers after confirmation. External interaction permission and service-side CORS support are required. The numerical solver calculates the screening result.

### Simulation model library and AI part completion

v0.8.18 uses the expanded feed with ESD and nominal series R/C/L downloads. KEMET MLCC documentation can be checked by full part number after approval. Restart the bridge from this version before using document lookup.

In the screening panel, open **通道模型（IBIS / S 参数）**. Select local files and the PCB terminal before running a simulation. The mapping applies to the current signal and window. Restart the bridge from this version for series R/C/L completion. [Coverage and limitations](MODEL-CATALOG.md)

- Open **Advanced → PCB信号仿真 → 仿真模型库**. Search the Built-in, Local and Online tabs by manufacturer, part number or package. The library supports JSON import and export, local download of reviewed records, and submission previews. The solver looks at built-in, local and cached reviewed records in that order.
- Open **器件模型** in the screening report to choose a compatible model for the current run or approve an online lookup. The extension sends the manufacturer, part number, pad numbers and public data-sheet excerpts to the selected AI. It checks the package, pin assignment, values and source pages. After confirmation, it saves the model locally and reruns the channel. The same part, package and pin assignment can reuse it offline.
- For AI completion, add Poppler's `pdftotext` to PATH and run `pdftotext -v`, or point `PCB_PDFTOTEXT_BIN` to the executable. Run `npm run codex:bridge` from this version's source and enable external interaction in JLCEDA. Use an authenticated Codex session or a per-request OpenAI or Claude API key. You can paste a direct official PDF URL if automatic lookup fails. [Model catalog](MODEL-CATALOG.md) · [Poppler](https://poppler.freedesktop.org/)
- To contribute a model, review the draft and submit it on GitHub, then enter the resulting Issue number in the library. Issue verification and inclusion in the reviewed catalog drive the status. [Catalog build and submissions](MODEL-CATALOG.md#目录构建与投稿--catalog-build-and-submissions)

#### Use Codex inside the JLCEDA extension

1. Import v0.8.0 or later. Install Node.js 20+ and the official Codex executable on the same computer. Run `npm run codex:bridge` from the project directory and keep it open.
2. In the extension's AI settings, select **Codex（ChatGPT 账号）**. Check your ChatGPT Plus session with the model-list button or use the connect button to start the official browser sign-in. Save the default or enter a model ID supported by your account. [Codex sign-in](https://learn.chatgpt.com/docs/auth)
3. Open High-speed Signal Screening on the active PCB. Local candidates appear first. The extension sends unresolved selected nets or unresolved high-speed hints to Codex automatically. It checks the model's results against the netlist.

To save model usage in v0.8.1, select traces before opening the panel and choose **只识别选中的网络**. The extension includes known pairing partners. Identical recognition input and model reuse an in-memory result while the new bridge runs. Use manual entry when the net names are already known. Wait for any active request to finish before restarting the bridge with the updated script.

Local discovery and numerical screening use no model requests. Select a trace before opening the panel if its net names and pin labels lack usable high-speed hints. The updated bridge asks Codex to approve numbered candidates and supply additional signals, reducing repeated output.

The local bridge listens on `127.0.0.1:33784`. Official Codex handles authentication, credentials, and account usage. If its executable is unavailable on PATH, set `PCB_CODEX_BIN` to the official binary before starting the bridge.

### Use Codex on the desktop with the official JLCEDA CLI

1. Sign in to the ChatGPT desktop app with your ChatGPT Plus account. Open this repository as a local folder in Codex. The project guidance in `AGENTS.md` describes how to read the board, identify signals, and screen presets. [Desktop app](https://learn.chatgpt.com/docs/app) · [Sign in with ChatGPT](https://learn.chatgpt.com/docs/auth)
2. Open the target board in JLCEDA Pro on the same computer. Run `npm ci` and `npm run build:cli` in the project folder to generate `dist/pcb-signal-cli.js`.
3. Ask the local Codex session to identify the routed high-speed signals on the active PCB and compare the HDMI and USB 2.0 presets. Codex uses the model in the current signed-in session. The official CLI reads the board, verifies the proposed nets, and runs the solver.

The workflow was exercised on Windows with JLCEDA Pro 4.1.128. The live PCB check verified 54 signal candidates and screened multiple presets of selected routes and the HDMI port.

### Official CLI commands

Keep JLCEDA Pro open on the target PCB. Pass `dist/pcb-signal-cli.js` to the official CLI using `invoke --code-file`. Replace `SESSION_ID` with an ID from `session list` and use the connector reference returned by the `pairs` operation. These examples use PowerShell.

```powershell
lceda-pro doctor | Out-String
lceda-pro session list | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"pairs"}' | Out-String
lceda-pro invoke --session SESSION_ID --code-file dist/pcb-signal-cli.js --args '{"operation":"analyze","connector":"USB5","lane":"ALL","mode":{"resolution":"4k","refreshHz":60}}' --timeout 45000 | Out-String
```

Valid lanes are `CLK`, `D0`, `D1`, `D2`, and `ALL`. Omitting `mode` selects 1080p60 RGB 8-bit. Use `mode.color` (`rgb` or `y420`), `mode.depth` (8, 10, or 12), and optionally `mode.pixelClockMHz`. See [the available resolution IDs](src/hdmi-mode.mjs). Add `"plotData":true` to a single-lane request for sampled eye, impedance, and sweep data. The JSON summary includes `mode`, `decision`, `channels`, and `scope`. Both operations are read-only.

For other interfaces, use the two read-only commands in the Chinese section. Pass the `protocol` and `id` returned by `signals` as `protocol` and `signal` to `analyze-signal`. Use `"mode":"ALL"` with either HDMI `analyze` or `analyze-signal` to obtain a preset list under `modes`. Single-mode responses include a decision and applicable conditions or data limits. HDMI reports lane-specific conditions inside `channels`.

For selections proposed by Codex, call `inventory`, then pass the returned `board.id` as `boardId` to `verify-signals` and `analyze-signal`. The latter accepts `selection` as a four-item array with the protocol, positive or single net name, negative net name or `null`, and the signal role. Use exact net names from the inventory. See the PowerShell examples in the Chinese section.

Run `npm test` for offline recognition, geometry, ESD, return-path, and RGMII checks. See the [changelog](CHANGELOG.md) for the scope of live validation.

For an AI desktop client that supports local MCP servers, use the **official JLCEDA CLI** with the JSON configuration above. Set `command` to the installed executable and use an absolute path to the built script when calling `invoke`. International clients use `easyeda-pro`. [Official CLI documentation](https://prodocs.lceda.cn/en/api/guide/cli.html)
