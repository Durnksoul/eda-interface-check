# 版本记录 · Changelog

## v0.9.2（本地测试版 · Local test build）

- 整板报告新增「使用当前 Codex」。直接复用官方 CLI 已登录的 ChatGPT 账号，保留扩展中已选的 Codex 模型。仅首筛时点击该入口，深入通道上限会切到默认的 8 条。
- 显示本机桥接、登录和等待浏览器授权的状态。未登录时可从报告发起官方登录，授权后自动回读。
- The whole-board report now selects the existing Codex CLI sign-in directly, preserves the saved model, and shows bridge and browser login status.

## v0.9.1（本地测试版 · Local test build）

- 整板仿真报告顶部提供「用联网 AI 分配并仿真」和「用本地规则仿真」。显示所选服务及模型、当次凭据提示、AI 请求状态、推荐采纳数，以及计算名单或顺序变化。
- 信号列表直接显示阻抗、参考回流、换层地过孔及相邻耦合的首筛依据。支持按问题筛选，点开网络就能看到档位结论和风险位置。
- Made whole-board AI depth selection a visible action with provider, model and outcome. Net rows show their main geometric finding and any completed channel verdict.

## v0.9

| 路线图 | 本版交付 |
| --- | --- |
| v0.8.17 | 保留已接入通道求解的 IBIS Input/I/O 接收端 RLC 和 Touchstone 1.x 双端口、四端口无源模型。 |
| v0.8.18 | 保留 15 条在线器件模型及可选原厂资料补模。已校验并保存的模型可离线复用。 |
| v0.8.19 | 内层对称带状线加入 HDMI 和通用通道求解。按孔实际接入层计算有效孔段，换参考面时核对地孔或电源参考回流。 |
| v0.8.20 | 从版图定位参考开口、换层回流、阻抗偏差及相邻线并行耦合。受支持的对称截面提供近端耦合估计，可比较多个近邻同时切换。 |
| v0.8.21 | 一次提取有网名信号走线，包含低速信号。先出首轮结果，随后计算选定数量的重点通道。可选 AI 只收量化特征，应用内建规则保护高风险项。 |
| v0.8.22 | 逐网查看结果、条件、缺项及坐标。提供线宽、线距和回流改进建议，使用相同初筛模型比较可计算的情景。可导出 JSON 和 Markdown。 |

Added whole-board screening, centered stripline, reference transitions, nearby-net coupling, optional AI depth selection and per-net reports. The board remains read-only. Scenario comparisons use the same reduced-order models as the original estimate. IBIS/Touchstone integration and the expanded online part library are preserved.

## v0.8.18（本地测试版 · Local test build）

- 在线扩充目录含 15 条模型，新增五条 ESD 和五条串联 R/C/L 标称模型。旧在线地址继续提供原来的五条 ESD。在线库和本机库支持按类别浏览。
- KEMET MLCC 可按完整料号自动找到原厂 PDF，并独立核对订单号、封装及标称电容。原厂订货和参数分表时，AI 可引用带同一完整料号的独立标称值行。确认保存后重算，同料号可离线复用。
- The expanded catalog provides 15 downloadable ESD and nominal series R/C/L records. Legacy readers retain the five-model feed. KEMET MLCCs can be resolved from part-specific factory PDFs, and AI-assisted extraction can cite a separate nominal-value row with the same exact order code.

## v0.8.17（本地测试版 · Local test build）

- 高速信号初筛可将无源 Touchstone 1.x 双端口或四端口模型接到指定 PCB 端点。核对端口方向、差模参考阻抗和频段后，级联进插损、回损与眼图计算。
- IBIS 按 PCB 完整料号和焊盘匹配 Input／I/O 接收模型，电容和封装 R/L/C 进入通道求解。报告显示使用的文件、端点及估算条件。
- 修复嘉立创 CLI 缺少浏览器 URL 构造器时内置模型库无法加载的问题。
- Added port-mapped passive Touchstone 1.x cascades and linear IBIS receiver loading to channel screening. The report identifies model files, terminals and assumptions.

验证通过 58 项自动化测试。通过嘉立创官方 CLI 在参考板 USB4 HDMI D0 上做只读对照。1080p60 在 742.5 MHz 的典型插损从 0.087 dB 增至 6.107 dB，归一化眼高由 98.9% 降至 49.5%。使用的 6.02 dB 参考模型为合成测试输入。IBIS 用已知参数文件核对了料号、引脚和眼图变化。

## v0.8.16（本地测试版 · Local test build）

- 模型库新增七类导航，24 条内置记录标明计算用途、判档依据或识别限制。新增本机 IBIS 模型字段查看与双端口 S 参数插损、回损计算。
- 非 HDMI 单路径通道可跨越串联电感。串联 R、C、L 缺少标称值时，可经确认从原厂订货行提取并保存标称参数。缺宽带模型的磁珠会提示具体位号。
- Added seven library categories and 24 built-in records with explicit roles. Local tools inspect IBIS metadata and calculate two-port Touchstone losses. Non-HDMI single-path analysis follows series inductors and supports confirmed R/C/L nominal values from manufacturer rows.

## v0.8.15（本地测试版 · Local test build）

- 修复模型库在编辑器中只显示原生按钮和搜索框的问题。样式和脚本统一按扩展包根路径加载。打包时校验面板资源路径与文件。
- Fixed the unstyled, empty model library by loading CSS and JavaScript from the extension root. Packaging checks panel resource paths and files.

## v0.8.14（本地测试版 · Local test build）

- 模型库按来源显示数量，左侧列出料号、厂家与封装，右侧展示当前查看的模型、参数与依据。本机勾选会列出所选料号，支持逐项取消和清空。
- 在线目录未缓存时提供随包目录预览，明确显示联网状态。初筛报告的器件模型仍决定当前通道使用的模型。
- The library now shows source counts, a searchable list and a detail pane. Batch selections remain visible across filters. The online tab labels the bundled preview separately from the live catalog.

## v0.8.13（本地测试版 · Local test build）

- 新增「仿真模型库」，分内置、本机、在线三个页签，支持检索、导入、导出、下载审核模型和预览社区投稿。报告可以选择与当前器件兼容的模型重算。
- 增加 TI `TPD1E01B04DPYR` 和 Nexperia `PESD5V0X1BCAL` 内置模型。扩充 HDMI、USB 两焊盘对地 ESD 补模。经同意读取原厂手册并让所选 AI 提取参数，扩展核对完整料号、封装、焊盘、单位和页码。确认后保存并重算，同料号可离线复用。
- 新增 GitHub Pages 静态目录、版本化 JSON、Issue 投稿表单和投稿状态核对。在线目录部署由仓库单独启动。
- Added built-in, local, and online model-library tabs with catalog search, JSON exchange, reviewed downloads, and submission previews. The screening report can rerun with a compatible model.
- Added two built-in shunt ESD devices. Approved AI lookups extract original data-sheet evidence, verify identity, footprint, pins and units, and save confirmed models for immediate recalculation and offline reuse.
- Added a static model catalog, versioned JSON, a GitHub Issue form, and local submission tracking. [模型目录 / Model catalog](MODEL-CATALOG.md)

验证记录。50 项自动化测试通过。用 TI `TPD1E04U04DPYR` 的原厂 PDF 实测资料下载、表格提取、证据校验及本机保存后读取。AI 请求格式用模拟响应测试。

Verification covered 50 automated tests. TI's TPD1E04U04DPYR PDF verified the live download, table extraction, evidence checks, and offline reuse after saving. Hosted AI endpoints were covered with simulated responses.

## v0.8.12（本地测试版 · Local test build）

- HDMI 判档先核对端点的料号与引脚。分别采用 TC358743XBG 的 HDMI 接收规格和 CM0 的 HDMI 输出规格，继续显示 PCB 通道估算。整口比较加入 1080p30。
- 按实际连线核对 TC358743XBG、CM0 与 27 MHz 参考时钟后，CSI 可选 594 和 972 Mb/s/通道的官方驱动档。结果注明固件配置条件。
- HDMI screening reports both PCB channel results and documented endpoint limits. CSI adds the Raspberry Pi driver profiles for the matched bridge and module. [模型目录 / Model catalog](MODEL-CATALOG.md)

## v0.8.11（本地测试版 · Local test build）

- USB 2.0 高速档从实际覆铜、独立填充、走线、焊盘与过孔提取回流网格。纳入接地保护支路、馈电器件和去耦，计算换层点回流阻抗并接入眼图。
- 根据几何核对相邻和背后的参考铜。逐插向检查正反向、100／300／500 ps 边沿及寄生敏感度。报告给出预估结果和影响判断的具体缺项。
- USB 2.0 High Speed extracts a copper return mesh and inserts its transition impedance into the eye calculation. It checks both directions per orientation and reports the impact of edge rate and parasitic assumptions. [Model catalog](MODEL-CATALOG.md)

验证记录。39 项自动化测试通过。用嘉立创 EDA 专业版 4.1.128 官方 CLI 只读复核参考板 USB6，D2、F2 及五颗去耦纳入回流网络。A、B 插向都通过 480 Mb/s 板内初筛，扫描最小眼宽均为 0.84 UI，最小眼高分别为 90.7% 和 88.0%。

Verification covered 39 automated tests and a read-only JLCEDA Pro 4.1.128 CLI run on the USB6 reference board. The return network included D2, F2 and five decoupling capacitors. Both orientations passed the 480 Mb/s board-level screen with a minimum eye width of 0.84 UI.

## v0.8.10（本地测试版 · Local test build）

- USB 2.0 480 Mb/s 对每个插向分别保留换层点至回流器件的几何证据。报告增加 240 MHz 和 700 MHz 器件端复阻抗估算，含对地保护器件、串联馈电器件和各颗去耦电容。两组高频寄生均为敏感度假设。
- 器件端阻抗和板内眼图分别报告。缺少换层点到地的覆铜与过孔高频模型时，档位继续标为回流未确认，并指出缺项。 [模型目录](MODEL-CATALOG.md)
- USB 2.0 High Speed reports the pad-side impedance of the identified return branches at 240 and 700 MHz for each connector orientation. Screening keeps the return unconfirmed when the plane and via path cannot be included in the eye model.

## v0.8.9（本地测试版 · Local test build）

- AI 识别与结果解读保留联网 Codex、OpenAI Chat Completions、OpenAI Responses 和 Claude Messages。取消 Ollama、LM Studio 和本地模型回退。未配置联网 AI 或密钥留空时，继续用板内规则识别。阻抗、扫频和眼图仍由本机 CPU 求解。
- 高速通道报告列出缺模型的器件位号、料号和原因。经同意后可联网核对目录支持的器件，保存有来源的近似模型并重算当前通道。已保存的模型可以在同一扩展安装中离线复用。 [模型目录](MODEL-CATALOG.md)
- Hosted recognition and explanations support Codex, OpenAI Chat Completions and Responses, and Claude Messages. Board rules handle unconfigured AI or blank credentials. The CPU solver remains available offline.
- Channel reports identify missing component models. Approved lookups can save supported, source-linked approximations locally and rerun screening. [Model catalog](MODEL-CATALOG.md)

验证记录。35 项自动化测试通过，覆盖旧配置迁移、空密钥、四种联网请求格式、离线求解和模型保存复用。两款 TI 器件的原厂资料查询实测通过。此次以本地安装包供测试。

Verification covered 35 automated tests, including settings migration, blank credentials, all four hosted integrations, offline solving, and saved-model reuse. The manufacturer lookup was also checked against TI's live site for both listed variants.

## v0.8.8（本地测试版 · Local test build）

- MIPI D-PHY 按已核对的器件与引脚检查单通道速率。新增 TC358743XBG 的 CSI-2 速率上限，保留 GM8775C 的 DSI 上限。两款均为 1 Gb/s/通道。 [Toshiba 数据手册](https://toshiba.semicon-storage.com/info/TC358743XBG_datasheet_en_20260511.pdf?did=35655&prodName=TC358743XBG)
- Raspberry Pi CM0 的 CSI/DSI 采用手册的 100 Ω 布线目标，并检查 P/N 长差是否超过建议的 0.15 mm。手册未公布最大单通道速率。板上的 FPC 端会提示缺排线和外接屏资料。 [CM0 数据手册](https://pip-assets.raspberrypi.com/categories/1286-raspberry-pi-compute-module-zero/documents/RP-009251-DS-3-cm0-datasheet.pdf#page=6)
- 每档同时显示板内插损、时延、P/N 时延差及独立的链路判断。超过已确认的器件上限时给出明确结论，缺端点参数时给出具体原因。P/N 长差按 PCB 实际铜线估算。
- D-PHY screening checks documented per-lane endpoint limits, including the TC358743XBG CSI-2 and GM8775C DSI limits. CM0 uses its documented 100 Ω routing target and 0.15 mm pair-length guidance. Reports retain the PCB estimate alongside a short reason for any incomplete link verdict.

验证记录。31 项本地测试通过。用嘉立创 EDA 专业版 4.1.128 官方 CLI 复测参考板 CSI、DSI 的时钟与八组数据对，共 80 项档位结果。CSI 超过 1 Gb/s/通道时明确显示 U5 的速率上限。CSI 到 1 Gb/s/通道的板内模型通过，CM0 端点仍缺最高速率。DSI 的 4.5、6 Gb/s/通道通过板内初筛，9 Gb/s/通道有数据对余量偏小。整条 DSI 链路仍缺排线、屏和 CM0 速率资料。

Verification covered 31 local tests and 80 live-board lane and rate combinations through the JLCEDA Pro 4.1.128 CLI. CSI rates above 1 Gb/s per lane exceed U5's rating. The DSI PCB estimate passed at 4.5 and 6 Gb/s per lane. The 9 Gb/s per lane case shows limited data-lane margin. Full DSI link screening requires the display, flex cable, and CM0 endpoint data.

## v0.8.7（本地测试版 · Local test build）

- USB 2.0 的分叉、回并和闭合铜线支路采用节点导纳求解。2、3、4 路以及更多并联支路使用同一套模型。频响及双向眼图保留全部铜线路径，长度、时延及沿程阻抗展示最短路径的估算值。
- 多个共享 D+/D− 的 Type‑C 口会逐个检查活动口和插向。在每个场景里只有一个活动触点，其余已知触点按开路建模。有源端启用状态或空闲端阻抗不明确时，报告指出缺项。板内回流仍按实际参考铜皮和过孔核对。
- USB 2.0 split and rejoin networks are solved as a single nodal circuit. The response and bidirectional eye include every connected copper branch. Path length, delay and impedance plots use the shortest route. Shared Type‑C ports are screened one contact at a time with inactive contacts open. Unknown driven port states and unverified return paths remain explicit.

验证记录。30 项本地测试通过，包括 2、3、4 路并联计算、四触点逐个激励，以及通过 EDA 布线读取入口复现四路分叉和回并。已用嘉立创 EDA 专业版 4.1.128 官方 CLI 复测参考板 USB6。D+、D− 各有一个三向汇合点。1.5 和 12 Mb/s 有条件预计能用，480 Mb/s 的两个插向均保留回流待确认。实板保持只读。

Verification covered 30 local tests, including two-, three-, and four-way networks and four contact selections. The JLCEDA Pro 4.1.128 CLI checked both orientations on the active PCB. Its 1.5 and 12 Mb/s results were conditional. The 480 Mb/s result still requires return-path verification.

## v0.8.6（本地测试版 · Local test build）

- 新增 Semtech RClamp0524PA（RClamp0524PATCT、C40960）差分等效模型。按手册的引脚角色识别串过焊盘，保护电容只加在有保护电路的引脚。板内铜线继续提供直通连接。跨差分对采用 0.30 pF 典型值和 0.40 pF 手册上限，封装电感仍为估计值。 [Semtech 数据手册第 2 页](https://datasheet.lcsc.com/lcsc/1809200030_SEMTECH-RClamp0524PATCT_C40960.pdf#page=2)
- HDMI 单对、整口和常用档位报告显示已算指标、缺项、超出门限的指标和适用条件。CLI 报告可用位号、引脚和网名定位缺模型或无法接上铜线的焊盘。
- Added the Semtech RClamp0524PA (RClamp0524PATCT, C40960) model. Its input pads carry the protection load and its flow-through output pads rely on PCB copper for continuity. The paired capacitance uses 0.30 pF typical and 0.40 pF maximum from the data sheet. Package inductance remains an estimate. HDMI reports retain computed metrics alongside missing inputs, threshold failures, and conditions.

验证记录。27 项本地测试通过。嘉立创 EDA 专业版 4.1.128 官方 CLI 在已打开的参考板上读取 D3–D6，并计算 USB4 和 USB5 的 1080p60 RGB 8-bit。两个口的时钟与三条数据通道均通过板内插损和眼图初筛门限。典型模型的最长可核对截面约为 129 Ω，板内初筛采用 100 Ω 端接假设。

Verification covered 27 local tests and the two HDMI ports on the live PCB through JLCEDA Pro 4.1.128 CLI. Both 1080p60 RGB 8-bit simulations passed the board-level loss and eye criteria. The longest modeled impedance sections are about 129 Ω. The channel model assumes 100 Ω terminations.

## v0.8.5（本地测试版 · Local test build）

- 在 USB 2.0 480 Mb/s 的详细依据里加入实际回流器件焊盘的位置、距离、传播时延下界和同网覆铜投影。区分保护管的理想容抗、保险丝的直流电阻参数和后级电容标称值。远端支路的高频阻抗仍需确认。
- High Speed reports now show the actual return-component pad geometry, propagation lower bounds, and same-net copper coverage along the straight projection. TVS reactance and fuse DC parameters are displayed separately from the unverified high-frequency loop.

## v0.8.4（本地测试版 · Local test build）

- USB 2.0 按 1.5、12、480 Mb/s 各自的最快边沿分析。结合真实叠层估计主线、换层及支线的往返时延，短通道低速档可在两组模型均达到门限时显示有条件初筛结论。
- 报告显示涉及的电源覆铜、网表中的直连去耦或经保险丝等器件的通路。480 Mb/s 回流未确认时明确指出待确认项。比较表分别列出两种插向的插损和眼宽，详细依据可展开查看。
- USB 2.0 now evaluates return uncertainty per preset using the fastest edge and the extracted round-trip delay. Low and Full Speed can be screened conditionally for short channels. High Speed still requires a verified return path.
- Reports show power-reference connectivity evidence and list each orientation's eye width and insertion loss in the preset comparison.

## v0.8.3（本地修正版 · Local correction）

- 从 PCB 信号仿真移除 v0.8.2 临时加入的「接口接线验收」面板。高速信号初筛、AI 模型和 USB-C 双插向仿真沿用前版。
- Removed the temporary wiring-check panel added in v0.8.2. High-speed screening, AI model configuration, and USB-C dual-orientation simulation are unchanged.

## v0.8.2（本地合并版 · Local combined build）

- **USB-C 的 USB 2.0 自动识别与双插向仿真**。按连接器 A6/B6 和 A7/B7 的实际网表查找差分对，支持 `D+`、`D-` 等通用网名。两种插向分别还原主线及另一侧的开路支线，把支线换层、过孔、焊盘与回流开口计入模型。每个速率档展示两种插向的结论，眼图和频响图可切换插向。
- **Automatic USB-C USB 2.0 discovery and dual-orientation screening**. Recognize generic data-net names by the receptacle pin mapping, then simulate both orientations with their actual open stubs, through vias, pad loads, and return-path gaps. Each preset reports both verdicts, with switchable plots.
- **本地识别优先**。打开或刷新面板先列出网表核对过的本地候选。选中的未知信号，或带高速网名与引脚线索但规则未识别的信号，会自动交给已配置的 Codex 或本机文本模型补认。AI 运行期间可初筛已列出的通道。
- **缩短 Codex 识别回复**。桥接给常见候选编号，Codex 只返回确认的编号和新增结果，扩展仍核对原始网表。识别、分档仿真和缓存流程保持兼容。
- **Local-first discovery and shorter Codex output**. Show verified local candidates immediately. Automatically send unresolved selected nets or unresolved high-speed hints to Codex or the configured local model. Codex approves numbered candidates and supplies additional signals when needed.
- **新增接口接线验收入口**。在原「PCB信号仿真」菜单内打开独立验收面板，通过接线表核对当前 PCB 的网表并定位漏接、反接和短接。复用「嘉立创接口接线验收」的检查逻辑。
- **Added a wiring check menu item**. Open the wiring panel from PCB Signal Simulator and check the current PCB netlist against a pin contract. The panel shares the checker from JLCEDA Interface Check.

验证记录。23 项本地测试通过。用嘉立创 EDA 专业版 4.1.128 的官方 CLI 自动识别实板上的 USB-C 数据对，完成三个速率档的双插向仿真并核对两个插向的眼图数据。结果保留回流路径无法确认时的「数据不足」判断。

Verification covered 23 local tests and automatic discovery on a live PCB through the official JLCEDA Pro 4.1.128 CLI. Both orientations were simulated at all three USB 2.0 rates. Eye traces were verified for each orientation. The report retained the insufficient-data verdict where the return path could not be confirmed.

## v0.8.1

- **缩小 Codex 识别范围**。可只识别 PCB 上已选中的走线。网名能明确配对时，自动补上差分对另一侧。返回结果仍通过当前 PCB 网表核对。
- **复用识别结果**。本机桥接运行期间，同一模型收到完全相同的识别输入时，直接复用缓存。切换仿真档位继续由本地求解器计算。
- **Scoped recognition and caching**. Recognize selected routed nets and their known partners, or reuse a previous result for identical input and model while the bridge is running.

## v0.8.0

- **扩展内接入 Codex**。在「AI 模型」选择 Codex 并连接 ChatGPT 账号后，从嘉立创扩展内发起信号识别。返回结果仍通过当前 PCB 网表校验。HDMI 仿真摘要也可交给 Codex 解读。
- **本机桥接**。使用预装的官方 Codex 程序和它的登录状态。扩展只发送待识别的网表摘要或待解读的仿真摘要。README 提供双语启动和账号连接说明。

- 桌面 Codex 可使用已登录的 ChatGPT 账号识别当前 PCB 的高速信号。嘉立创官方 CLI 增加 `verify-signals`，并支持按已核对的网名进行分档初筛。核对和初筛都可校验 PCB 标识。
- 增加 `npm run build:cli`、Codex 项目指引和双语接入说明。
- Codex desktop can read the active PCB via the official JLCEDA CLI. New CLI operations verify model-proposed net selections and screen their presets. Added a CLI-only build and bilingual setup instructions.
- The extension can use Codex directly for signal recognition and HDMI report interpretation through a loopback bridge. Official Codex handles the ChatGPT account sign-in.

验证记录。15 项离线测试通过。用嘉立创 EDA 专业版 4.1.128 的编辑器 API 跑通扩展同款 Codex 识别链路，当前实板的整板请求约 148 秒完成，并将识别出的 USB 2.0 差分对送入 480 Mb/s 初筛。验证了本机已有的 ChatGPT 登录状态，客户端安装界面与扩展市场本次未实测。

Fifteen offline tests passed. The extension's recognition path was exercised through the JLCEDA Pro 4.1.128 editor API with an existing ChatGPT sign-in. The live board request completed in about 148 seconds and the recognized USB 2.0 pair proceeded to 480 Mb/s screening. Client installation and the Extension Manager were outside this run.

## v0.7.0

- **回流开口和换层入模**。根据实际叠层、参考层、覆铜边缘、避空和回流过孔估算典型与保守的信号。报告列出主线和支线的回流开口长度，以及无法确认的部分。
- **计算 ESD、串联器件和支线**。沿实际铜线定位负载，建模 RCLAMP0524P、0402ESDA-05N、ESD5344D、可识别的串阻和隔直电容，以及简单开路和有终端的支线。支持偏心焊盘接触、过孔焊盘接触和重叠铜线合并。
- **按档位给出判断**。其他接口可一键比较所选信号的全部预设；HDMI 可比较整口的常用视频档位，保留独立分辨率、刷新率和 EDID 时钟。CLI 的 `mode: "ALL"` 输出多档判断和条件。
- **按接口说明条件**。USB 2.0 检查双向眼图，USB 3.x 5 Gb/s 额外估算参考均衡。MIPI 检查 GM8775C 的速率上限。以太网区分 MDI 铜段和整口，RGMII 列出可识别的延时绑带和需要核对的软件设置，PHY 参考时钟有 25/125 MHz 两档。
- **延续 AI 识别与手动添加**。AI 仍通过所选联网服务或本机文本模型识别板上的已布线信号，网表复核后再加入列表。界面和 CLI 使用同一数值模型。

验证记录。11 项离线测试通过；使用嘉立创 EDA 专业版 4.1.128 的官方 CLI，只读还原实板上的 56 条候选通道，覆盖 HDMI、USB、MIPI、LVDS、以太网和 PHY 参考时钟。安装包通过 CRC 和 manifest 检查。客户端导入、扩展管理器、联网模型与实物通信未实测。

- **Return paths and copper topology**. The solver includes lateral reference-plane openings, via parasitics, supported ESD networks, series components, and simple open or loaded branches at their actual positions.
- **Per-preset verdicts**. Compare a signal across presets or an HDMI port across common video modes. The official CLI adapter supports `mode: "ALL"`.
- **Protocol-specific conditions**. USB 2.0 uses both directions. USB 3.x Gen 1 includes a reference equalizer case. RGMII reports detectable delay straps and required firmware and timing checks. AI recognition and manual entry share the same numerical screening.

Verification covered 11 offline tests, 56 candidate routes read through the official CLI in JLCEDA Pro 4.1.128, and package CRC and manifest checks. Client import, the Extension Manager, live model calls, and hardware links remain untested.

## v0.6.0

- **菜单合并**。HDMI 和其他接口统一从「高速信号初筛」打开。HDMI 保留分辨率、刷新率、色深、手填像素时钟、整口初筛及 SPICE 导出。
- **AI 识别当前 PCB**。使用「AI 模型」中选定的服务，读取板上已布线网络、器件和引脚关系，只把通过网表核对的信号列在面板里。未布线的预留网络不会自动出现。联网识别需在面板确认。密钥留空时尝试本机模型。
- **手动添加**。模型漏识别、不可用或关闭时，可从当前板的网名中选单端信号或 P/N 差分对。HDMI 以所选 Type A 连接器的真实引脚映射为准。
- **数据不足的依据**。结果展示不能确认地铜的走线长度、涉及参考层及门限。对分支拓扑、走线末端异常及缺少器件寄生模型分别提示。
- **安装与复现**。README 按直接导入、源码构建、本机 AI、联网 API 和桌面 CLI 说明前置条件。加入可运行的识别、错配过滤、手动添加及模型格式测试。

验证记录。已用嘉立创 EDA 专业版 4.1.128 的官方 CLI 读取当前 PCB，核对已布线信号及预留网络，并复算 HDMI 1080p60 和多组高速信号。模型调用格式、空密钥回落、网表结果校验及回流提示通过离线测试。联网模型实调及客户端导入界面未验证。

- **Unified screening**. HDMI timing controls and other protocols share the High-speed Signal Screening panel.
- **AI detection**. The selected model proposes routed signals for the active PCB. The selector lists results verified against its netlist. Remote recognition requires confirmation.
- **Manual entry**. Choose actual PCB nets when detection misses a signal or a model is unavailable. The README documents prerequisites and validation commands.
- **Uncertainty details**. Reports show the length and reference layers of unconfirmed return paths. Branches, incomplete topology, and missing component models have separate messages.

## v0.5.0

- 增加 USB 2.0/3.x、MIPI CSI/DSI D-PHY、LVDS、DP/eDP、PCIe、SATA 和以太网 MDI/RGMII 的分档初筛。增加 CLI 的 `signals` 与 `analyze-signal`。
- Added speed presets and PCB-only screening for USB, MIPI D-PHY, LVDS, DP/eDP, PCIe, SATA, and Ethernet. Added read-only CLI operations.

## v0.4.0

- HDMI 初筛支持独立选择分辨率与刷新率。移除独立的差分网络扫描和走线阻抗估算入口。
- Added independent HDMI resolution and refresh presets. Retired the standalone differential-net scan and impedance menu entries.

## v0.3.3

- 增加 HDMI 板内通道初筛、可切换的本机/联网 AI 解读，以及嘉立创官方 CLI 对接。
- Added HDMI channel screening, selectable local/remote AI interpretation, and the official JLCEDA CLI adapter.
