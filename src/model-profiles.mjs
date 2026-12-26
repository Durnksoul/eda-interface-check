import { endpointSpecs } from './hdmi-endpoints.mjs'
import { scenarios } from './usb-return-solve.mjs'

export const categoryNames = ['保护器件', '电阻与电容', '电感与磁性器件', '连接器与排线', '芯片收发端', 'IBIS 与 S 参数', '走线与回流']
const profile = (category, mpn, maker, status, scope, params, source, aliases = []) =>
  ({ category, mpn, maker, status, scope, params, source, aliases, package: status })
const solver = '参与计算'
const rating = '仅用于判档'
const reference = '仅识别与提示'
const pair = key => [scenarios.typical[key], scenarios.stress[key]].map(values => values.join(' Ω / ') + ' nH').join('，')
export const profiles = [
  profile(4, 'IS62WV51216EBLL-45TLI', 'ISSI', solver, '并行 SRAM · TSOP 44，连续读和 WE 写窗口。', '45 / 55 ns 速度级，写数据建立 28 ns，地址变化后输出保持 8 ns。', 'https://www.issi.com/WW/pdf/62-65WV51216EALL-BLL.pdf', ['IS65WV51216EBLL','IS62WV51216EALL','IS65WV51216EALL','SRAM']),
  profile(4, 'AT27C256R-45PU', 'Microchip', solver, 'PDIP 28，5 V 并行 EPROM 连续读。', '45 / 70 ns 访问时间，输出保持 7 ns。', 'https://www.microchip.com/en-us/product/AT27C256R', ['AT27C256R-70PU','ROM']),
  profile(4, 'W25Q128JVSIQ', 'Winbond', solver, '标准 SPI Fast Read 时序，仅单线读。', '时钟到输出 6 ns，输入建立/保持 1/2 ns。', 'https://www.winbond.com/hq/support/documentation/?pno=W25Q128JVSIQ', ['W25Q128JVSIM','SPI Flash']),
  profile(4, 'IS42S16400J-7TLI', 'ISSI', solver, 'TSOP II 54，SDR SDRAM，CL3。', '5 / 6 / 7 ns 速度级，输入建立/保持 1.5/0.8 ns。', 'https://www.issi.com/ww/pdf/42-45s16400j.pdf', ['IS42S16400J','IS45S16400J','SDRAM']),
  profile(0, 'BDFN2C051V', 'BORN', solver, 'USB 供电覆铜到地支路。按焊盘与板内铜形定位。', '结电容 10 pF，估算 ESR / ESL 为 ' + pair('diode'), 'https://www.lcsc.com/product-detail/C152024.html', ['C152024']),
  profile(0, 'BSMD0805-100-6V', 'BHFUSE', solver, 'USB 供电回流的自恢复保险丝。按直流电阻和估算电感建模。', pair('feed'), 'https://www.lcsc.com/product-detail/C883112.html', ['C883112', '保险丝']),
  profile(1, '串联及分流电阻', '通用 R', solver, '双焊盘器件。按网表阻值计算串联或对参考网分流负载。', '串联封装电感假设 0.14 / 0.32 nH'),
  profile(1, '交流耦合电容', '通用 C', solver, '可追踪的串联电容取网表标称值。', '估算 ESR 0.03 / 0.07 Ω，ESL 0.25 / 0.65 nH'),
  profile(1, '去耦电容', 'USB 回流网格', solver, '按电源和地焊盘及标称容值建立串联 RLC 支路。', '估算 ESR / ESL 为 ' + pair('cap')),
  profile(2, '串联电感', '通用 L', solver, '非 HDMI 单路径走线，按网表电感值计算。仅适用于自谐振频率以下。', '理想串联 L，未计绕组损耗和寄生电容。'),
  profile(2, '磁珠与共模电感', 'FB / CMC', reference, '仅有单频阻抗时无法还原宽带响应。', '磁珠需复阻抗曲线，共模电感需端口映射和耦合参数。'),
  profile(2, 'G2406S', '以太网磁性器件', reference, '识别铜段端点。整口还需另一侧铜段和网线。', '缺变压器宽带传输模型。'),
  profile(3, 'USB Type-C', 'USB 2.0', solver, '按 A6/B6、A7/B7 两个插向计算未使用触点及支线。', '开路焊盘电容假设 0.10 / 0.23 pF。未覆盖整根 USB 线缆。'),
  profile(3, 'HC-FPC-05-09-22RLTAG', 'MIPI DSI', reference, 'FPC 连接器。板内初筛止于连接器焊盘。', '整链路还需要屏幕、排线型号与实际速率。', 'https://www.lcsc.com/product-detail/C5213756.html', ['C5213756']),
  ...Object.values(endpointSpecs).map(spec => profile(4, spec.name, 'HDMI TMDS', rating,
    '核对芯片料号及 CLK、D0、D1、D2 引脚。', spec.maxWidth + ' × ' + spec.maxHeight + ' @ ' + spec.documentedHz + ' Hz' +
    (spec.maxTmdsMHz ? '，TMDS ' + spec.maxTmdsMHz + ' MHz' : '，更高刷新率需额外依据。'), spec.source)),
  profile(4, 'TC358743XBG', 'Toshiba · CSI-2', rating, '连接 CM0 且参考时钟和引脚匹配时识别驱动档。', '每通道上限 1 Gb/s，驱动档 594 / 972 Mb/s。', 'https://github.com/raspberrypi/linux/blob/rpi-6.18.y/drivers/media/i2c/tc358743.c#L1955-L1992'),
  profile(4, 'GM8775C', 'DSI 接收端', rating, '用于 D-PHY 速率上限核对。', '每通道 1 Gb/s。'),
  profile(4, 'RTL8211F', 'Realtek · RGMII', reference, '检查 24、25 脚延时绑带及上下拉。', '固件寄存器与整组建立保持时间仍需核对。'),
  profile(6, '外层微带线', 'PCB 叠层', solver, '用线宽、间距、铜厚、介质厚度及介电常数分段估算。', '阻抗、传播时延及损耗。'),
  profile(6, '过孔与参考面开口', 'PCB 换层', solver, '按孔径、板厚、避空和参考铜覆盖计算。', '集总电感与电容，无法确认的避空按近似值估算。'),
  profile(6, '回流网格', 'USB 2.0 High Speed', solver, '从铜形、地层、过孔和回流器件计算换层阻抗。', '典型 / 保守耦合假设 5% / 20%。'),
]
