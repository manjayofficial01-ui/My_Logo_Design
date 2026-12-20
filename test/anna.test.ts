import { describe, expect, it } from 'vitest';
import {
  ANNA_ENERGY_CONFIRM_THRESHOLD,
  ANNA_ENERGY_ESTIMATE,
  annaCopy,
  buildAnnaRequest,
  clampMaxTokens,
  classifyAnnaError,
  isSystemRoleError,
  MAX_SYNC_TOKENS,
  needsEnergyConfirm,
} from '../src/anna/host';
import { annaActive, annaComplete, annaCopyNow, annaLoadDoc, annaSaveDoc, connectAnna, isAnnaWindow } from '../src/anna/adapter';

describe('Anna host helpers', () => {
  it('keeps the AI batch estimate inside the Tier 1 cap and below the modal threshold', () => {
    expect(ANNA_ENERGY_ESTIMATE).toBeGreaterThanOrEqual(1);
    expect(ANNA_ENERGY_ESTIMATE).toBeLessThanOrEqual(5);
    expect(needsEnergyConfirm(ANNA_ENERGY_ESTIMATE)).toBe(false);
    expect(needsEnergyConfirm(ANNA_ENERGY_CONFIRM_THRESHOLD)).toBe(false);
    expect(needsEnergyConfirm(ANNA_ENERGY_CONFIRM_THRESHOLD + 1)).toBe(true);
    expect(needsEnergyConfirm(Number.NaN)).toBe(false);
  });

  it('labels the upfront cost in English and Chinese', () => {
    expect(annaCopy('en').energyLabel).toBe(`Estimated cost: ~${ANNA_ENERGY_ESTIMATE} Energy`);
    expect(annaCopy('zh-CN').energyLabel).toContain('能量');
    expect(annaCopy('zh').savedDurable).toContain('Anna 账户');
    expect(annaCopy(null).savedSession).toMatch(/not saved to your Anna account/);
    expect(annaCopy('fr').energyLabel).toBe(annaCopy('en').energyLabel);
  });

  it('clamps maxTokens to the sync ceiling and keeps thinking off', () => {
    expect(clampMaxTokens(99999)).toBe(MAX_SYNC_TOKENS);
    expect(clampMaxTokens(10)).toBe(64);
    expect(clampMaxTokens(Number.NaN)).toBe(4096);
    const req = buildAnnaRequest('system prompt', 'user brief', 4000, 0.7);
    expect(req.thinking).toBe(false);
    expect(req.maxTokens).toBe(4000);
    expect(req.temperature).toBe(0.7);
    expect(req.messages).toEqual([{ role: 'user', content: 'user brief' }]);
    expect('temperature' in buildAnnaRequest('s', 'u', 1000, null)).toBe(false);
  });

  it('classifies quota, timeout, invalid and provider errors fail-closed', () => {
    const quota = classifyAnnaError(Object.assign(new Error('APP_QUOTA_EXCEEDED: 429'), { code: 'APP_QUOTA_EXCEEDED' }));
    expect(quota).toMatchObject({ final: true, retryable: false, code: 'APP_QUOTA_EXCEEDED' });
    expect(quota.message).toBe(annaCopy('en').quota);

    const timeout = classifyAnnaError(new Error('APP_TIMEOUT: host did not answer'));
    expect(timeout).toMatchObject({ final: true, retryable: false, code: 'APP_TIMEOUT' });

    const denied = classifyAnnaError(new Error('permission_denied: llm'));
    expect(denied.final).toBe(true);
    expect(denied.retryable).toBe(false);

    const provider = classifyAnnaError(new Error('APP_PROVIDER_ERROR: upstream 502'));
    expect(provider).toMatchObject({ final: false, retryable: true, code: 'APP_PROVIDER_ERROR' });

    expect(isSystemRoleError(new Error('system role is not supported by this model'))).toBe(true);
    expect(isSystemRoleError(new Error('network down'))).toBe(false);
  });
});

describe('Anna adapter gating (standalone web/desktop/Node)', () => {
  it('stays inert outside an Anna window', async () => {
    expect(isAnnaWindow()).toBe(false);
    expect(annaActive()).toBe(false);
    expect(await connectAnna()).toBe(false);
    expect(await annaLoadDoc()).toBeNull();
    expect(await annaSaveDoc({} as never)).toBe(false);
    await expect(annaComplete({ system: 's', user: 'u', maxTokens: 1000, temperature: null })).rejects.toThrow();
    expect(annaCopyNow().energyLabel).toContain('Energy');
  });
});
