import assert from 'node:assert/strict'
import { test } from 'node:test'
import { money, parseRubles, rubles } from '../src/lib.js'

test('Ввод и отображение сумм без округления двоичных дробей', () => {
  assert.equal(parseRubles('1 234,50'), 123450)
  assert.equal(parseRubles('0.29'), 29)
  assert.equal(parseRubles('12,005'), 0)
  assert.equal(parseRubles('1e5'), 0)
  assert.equal(parseRubles('-1'), 0)
  assert.equal(money(-1000001), '−10\u00a0000,01\u00a0₽')
  for (const value of [1, 10, 100, 12345, 9999999999, 49999999995000]) {
    assert.equal(parseRubles(rubles(value)), value)
  }
})
