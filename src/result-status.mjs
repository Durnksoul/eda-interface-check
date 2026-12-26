// Keep protocol decisions separate from the amount of usable numerical data.
export function calculationStatus(decision, computed) {
  if (decision === 'unknown') return computed ? 'PARTIAL' : 'INSUFFICIENT'
  return { works: 'PASS', fails: 'FAIL', conditional: 'CONDITIONAL' }[decision]
}

export function partialVerdict(codes) {
  const labels = {
    RETURN_UNCONFIRMED: '回流未确认', VIA_GEOMETRY: '需核对过孔回流和避空',
    MISSING_MODEL: '缺器件模型', MISSING_ENDPOINT: '需确认收发端',
    MISSING_HIGH_RATE_MODEL: '缺高速端点模型', MISSING_LANES: '需核对其余通道',
    MODE_CONVERSION: '缺模式转换模型', MISSING_ROUTE: '部分插向未算出',
  }
  return '已估算板内参数，' + (labels[codes[0]] ?? '缺实际工作条件') + '，暂不能判定'
}
