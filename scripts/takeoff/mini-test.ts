/**
 * The handful of vitest calls the takeoff tests use, so the suite moved over from
 * the estimating app word for word instead of being rewritten. The PM Platform runs
 * tests as plain tsx scripts; this keeps that, with no new test framework.
 */

type Test = { name: string; fn: () => unknown | Promise<unknown> };
const tests: Test[] = [];
const prefix: string[] = [];

export function describe(name: string, fn: () => void) {
  prefix.push(name);
  fn();
  prefix.pop();
}

export function it(name: string, fn: () => unknown | Promise<unknown>) {
  tests.push({ name: [...prefix, name].join(" > "), fn });
}

function fail(msg: string): never {
  throw new Error(msg);
}

const show = (v: unknown) => JSON.stringify(v);

export function expect(actual: unknown) {
  const m = {
    toBe: (e: unknown) => Object.is(actual, e) || fail(`expected ${show(actual)} to be ${show(e)}`),
    toEqual: (e: unknown) =>
      show(actual) === show(e) || fail(`expected ${show(actual)} to equal ${show(e)}`),
    toBeCloseTo: (e: number, digits = 2) =>
      Math.abs((actual as number) - e) < Math.pow(10, -digits) / 2 ||
      fail(`expected ${actual} to be close to ${e} (${digits} digits)`),
    toBeGreaterThan: (e: number) => (actual as number) > e || fail(`expected ${actual} > ${e}`),
    toBeLessThan: (e: number) => (actual as number) < e || fail(`expected ${actual} < ${e}`),
    toBeTruthy: () => !!actual || fail(`expected ${show(actual)} to be truthy`),
    toContain: (e: unknown) =>
      (actual as { includes(x: unknown): boolean }).includes(e) ||
      fail(`expected ${show(actual)} to contain ${show(e)}`),
    toHaveLength: (n: number) =>
      (actual as { length: number }).length === n ||
      fail(`expected length ${(actual as { length: number }).length} to be ${n}`),
    toMatch: (re: RegExp | string) =>
      (typeof re === "string" ? String(actual).includes(re) : re.test(String(actual))) ||
      fail(`expected ${show(actual)} to match ${re}`),
  };
  return m;
}

export async function run(): Promise<boolean> {
  let passed = 0;
  const failures: string[] = [];
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log(`  PASS  ${t.name}`);
    } catch (err) {
      failures.push(`${t.name} - ${err instanceof Error ? err.message : String(err)}`);
      console.log(`  FAIL  ${t.name}`);
    }
  }
  console.log(`\n${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.log(`  - ${f}`);
  return failures.length === 0;
}
