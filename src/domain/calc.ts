/**
 * Calculator engine. The expression is a plain string made of digits, ".",
 * the operators + - * / and "%". Nothing is ever passed to eval.
 */

export type CalcKey =
  | '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9'
  | '00' | '.' | '+' | '-' | '*' | '/' | '%' | 'back' | 'clear' | '='

const OPERATORS = '+-*/'
const MAX_EXPRESSION = 48
const MAX_DIGITS = 12

function isOperator(char: string | undefined): boolean {
  return char !== undefined && OPERATORS.includes(char)
}

/** The number being typed at the end of the expression ("" if an operator comes last). */
function currentNumber(expr: string): string {
  const match = /[0-9.]*%?$/.exec(expr)
  return match ? match[0] : ''
}

/** Returns the expression after one key press. Keys that make no sense are ignored. */
export function pressKey(expr: string, key: CalcKey): string {
  if (key === 'clear') return ''
  if (key === 'back') return expr.slice(0, -1)
  if (key === '=') {
    const value = evaluate(expr)
    return value === null ? expr : formatResult(value)
  }

  const last = expr.at(-1)
  const number = currentNumber(expr)

  if (isOperator(key)) {
    if (expr === '') return key === '-' ? '-' : ''
    if (expr === '-') return expr
    if (isOperator(last)) return expr.slice(0, -1) + key
    if (last === '.') return expr.slice(0, -1) + key
    return expr.length >= MAX_EXPRESSION ? expr : expr + key
  }

  if (key === '%') {
    if (number === '' || number.endsWith('%') || number === '.') return expr
    return (last === '.' ? expr.slice(0, -1) : expr) + '%'
  }

  // After a percent sign only an operator may follow.
  if (number.endsWith('%')) return expr
  if (expr.length >= MAX_EXPRESSION) return expr

  if (key === '.') {
    if (number.includes('.')) return expr
    return number === '' ? `${expr}0.` : `${expr}.`
  }

  const digits = number.replace('.', '').length
  if (key === '00') {
    if (number === '' || number === '0') return number === '' ? `${expr}0` : expr
    return digits + 2 > MAX_DIGITS ? expr : `${expr}00`
  }

  if (digits >= MAX_DIGITS) return expr
  if (number === '0') return expr.slice(0, -1) + key
  return expr + key
}

interface Factor {
  value: number
  percent: boolean
}

interface Term {
  sign: 1 | -1
  factors: Factor[]
  ops: ('*' | '/')[]
}

function parse(expr: string): Term[] | null {
  const terms: Term[] = []
  let index = 0
  let sign: 1 | -1 = 1
  let term: Term | null = null
  let expectNumber = true

  while (index < expr.length) {
    const char = expr[index] as string
    if (expectNumber) {
      if (char === '-' && term === null && terms.length === 0) {
        sign = -1
        index += 1
        continue
      }
      const match = /^(\d+\.?\d*|\.\d+)(%?)/.exec(expr.slice(index))
      if (!match) return null
      const factor: Factor = { value: Number(match[1]), percent: match[2] === '%' }
      if (term === null) term = { sign, factors: [factor], ops: [] }
      else term.factors.push(factor)
      index += match[0].length
      expectNumber = false
      continue
    }
    if (char === '*' || char === '/') {
      if (term === null) return null
      term.ops.push(char)
    } else if (char === '+' || char === '-') {
      if (term === null) return null
      terms.push(term)
      term = null
      sign = char === '+' ? 1 : -1
    } else {
      return null
    }
    index += 1
    expectNumber = true
  }

  if (expectNumber || term === null) return null
  terms.push(term)
  return terms
}

function termValue(term: Term): number {
  let value = (term.factors[0] as Factor).percent ? (term.factors[0] as Factor).value / 100 : (term.factors[0] as Factor).value
  for (let i = 0; i < term.ops.length; i += 1) {
    const factor = term.factors[i + 1] as Factor
    const operand = factor.percent ? factor.value / 100 : factor.value
    value = term.ops[i] === '*' ? value * operand : value / operand
  }
  return value
}

/**
 * Works out the expression. A trailing operator or dot is ignored, so the
 * result can be shown while the person is still typing.
 * "200+10%" means 200 plus 10% of 200, as on a shop calculator.
 * Returns null for an empty or broken expression and for division by zero.
 */
export function evaluate(expression: string): number | null {
  const expr = expression.replace(/[+\-*/.]+$/, '')
  if (expr === '') return null
  const terms = parse(expr)
  if (!terms) return null

  let total = 0
  terms.forEach((term, position) => {
    const lonePercent = term.factors.length === 1 && (term.factors[0] as Factor).percent
    const value = position > 0 && lonePercent ? (total * (term.factors[0] as Factor).value) / 100 : termValue(term)
    total += term.sign * value
  })

  if (!Number.isFinite(total)) return null
  return Math.round(total * 1e8) / 1e8
}

/** A result as expression text, so the next key press can continue from it. */
export function formatResult(value: number): string {
  const rounded = Math.round(value * 1e8) / 1e8
  const text = String(rounded)
  if (!text.includes('e')) return text
  // Very small numbers print in exponent form; write them out. Past 1e21 even that
  // gives exponent form, which the calculator cannot read back, so such a result
  // becomes 0 and the sum starts again.
  const plain = rounded.toFixed(8).replace(/\.?0+$/, '')
  return plain.includes('e') ? '0' : plain
}

/** True when the expression is more than a single number, so "=" has work to do. */
export function hasOperation(expr: string): boolean {
  return /[+*/%]/.test(expr) || expr.lastIndexOf('-') > 0
}

/** The expression with the signs people expect to read: x, the division sign and a real minus. */
export function prettyExpression(expr: string): string {
  return expr.replace(/\*/g, ' × ').replace(/\//g, ' ÷ ').replace(/\+/g, ' + ').replace(/-/g, ' − ').trim()
}
