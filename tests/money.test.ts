import { describe, expect, it } from 'vitest';
import {
  formatCentsToBRL,
  formatCentsToInput,
  MAX_AMOUNT_CENTS,
  parseBRLInputToCents,
  parseMaskCurrencyInput,
} from '@/lib/domain/money';

describe('Conversão e formatação monetária BRL (centavos inteiros)', () => {
  it('converte formatos brasileiros e decimais comuns sem erro de ponto flutuante', () => {
    expect(parseBRLInputToCents('19,99')).toBe(1999);
    expect(parseBRLInputToCents('1.234,56')).toBe(123456);
    expect(parseBRLInputToCents('R$ 250,00')).toBe(25000);
    expect(parseBRLInputToCents('100')).toBe(10000);
    expect(parseBRLInputToCents('100,5')).toBe(10050);
    expect(parseBRLInputToCents('49.90')).toBe(4990);
    expect(parseBRLInputToCents('0,01')).toBe(1);
    expect(parseBRLInputToCents('-150,25')).toBe(-15025);
    expect(parseBRLInputToCents('1.000')).toBe(100000);
    expect(parseBRLInputToCents('1.234.567,89')).toBe(123456789);
  });

  it('rejeita entradas inválidas ou com mais de duas casas decimais', () => {
    expect(parseBRLInputToCents('')).toBeNull();
    expect(parseBRLInputToCents('abc')).toBeNull();
    expect(parseBRLInputToCents('12,345')).toBeNull();
    expect(parseBRLInputToCents('12,3,4')).toBeNull();
    expect(parseBRLInputToCents('1.23.45')).toBeNull();
  });

  it('formata centavos inteiros para BRL e texto editável pt-BR', () => {
    expect(formatCentsToBRL(123456).replace(/\u00a0/g, ' ')).toBe('R$ 1.234,56');
    expect(formatCentsToBRL(0).replace(/\u00a0/g, ' ')).toBe('R$ 0,00');
    expect(formatCentsToBRL(-5000).replace(/\u00a0/g, ' ')).toBe('-R$ 50,00');
    expect(formatCentsToInput(123456)).toBe('1.234,56');
    expect(formatCentsToInput(50)).toBe('0,50');
  });

  it('aplica máscara monetária da direita para a esquerda com centavos automáticos', () => {
    expect(parseMaskCurrencyInput('2')).toEqual({ cents: 2, formatted: '0,02' });
    expect(parseMaskCurrencyInput('0,022', 2)).toEqual({
      cents: 22,
      formatted: '0,22',
    });
    expect(parseMaskCurrencyInput('11822')).toEqual({
      cents: 11822,
      formatted: '118,22',
    });
    expect(parseMaskCurrencyInput('123456')).toEqual({
      cents: 123456,
      formatted: '1.234,56',
    });

    // Colagem e remoção de não-dígitos
    expect(parseMaskCurrencyInput('118,22')).toEqual({
      cents: 11822,
      formatted: '118,22',
    });
    expect(parseMaskCurrencyInput('R$ 1.234,56')).toEqual({
      cents: 123456,
      formatted: '1.234,56',
    });
    expect(parseMaskCurrencyInput('118,22abc', 11822)).toEqual({
      cents: 11822,
      formatted: '118,22',
    });

    // Backspace e limpeza
    expect(parseMaskCurrencyInput('118,2', 11822)).toEqual({
      cents: 1182,
      formatted: '11,82',
    });
    expect(parseMaskCurrencyInput('0,0', 2)).toEqual({
      cents: 0,
      formatted: '0,00',
    });
    expect(parseMaskCurrencyInput('0,0', 0)).toEqual({
      cents: null,
      formatted: '',
    });
    expect(parseMaskCurrencyInput('', 2)).toEqual({
      cents: null,
      formatted: '',
    });

    // Limite máximo de 999_999_999 centavos e roundtrip com parseBRLInputToCents
    const maxInput = parseMaskCurrencyInput('999999999');
    expect(maxInput).toEqual({
      cents: MAX_AMOUNT_CENTS,
      formatted: '9.999.999,99',
    });
    expect(parseBRLInputToCents(maxInput.formatted)).toBe(MAX_AMOUNT_CENTS);
    expect(parseMaskCurrencyInput('9.999.999,991', MAX_AMOUNT_CENTS)).toEqual({
      cents: MAX_AMOUNT_CENTS,
      formatted: '9.999.999,99',
    });
  });
});
