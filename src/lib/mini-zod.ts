// Lightweight, zero-dependency schema validator with a Zod-compatible subset API (`safeParse`, `parse`, `.shape`).
// Used by src/lib/inquiry/schema.ts so the React inquiry island does not ship Zod (~25 kB gzip) to the browser.

export interface SchemaIssue {
  path: (string | number)[];
  message: string;
}

export type SafeParseResult<T> =
  | { success: true; data: T; error?: never }
  | { success: false; data?: never; error: { issues: SchemaIssue[] } };

type ParseFn<T> = (input: unknown) => SafeParseResult<T>;

const ok = <T>(data: T): SafeParseResult<T> => ({ success: true, data });
const fail = (message: string, path: (string | number)[] = []): SafeParseResult<never> => ({
  success: false,
  error: { issues: [{ path, message }] },
});

const EMAIL_RE =
  /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class Schema<T> {
  readonly _output!: T;
  protected readonly _parse: ParseFn<T>;

  constructor(parse: ParseFn<T>) {
    this._parse = parse;
  }

  safeParse(input: unknown): SafeParseResult<T> {
    return this._parse(input);
  }

  parse(input: unknown): T {
    const res = this._parse(input);
    if (!res.success) throw new Error(res.error.issues.map((i) => i.message).join('; '));
    return res.data;
  }

  refine(check: (value: T) => boolean, message = 'Invalid value'): Schema<T> {
    return new Schema((input) => {
      const res = this._parse(input);
      if (!res.success) return res;
      return check(res.data) ? res : fail(message);
    });
  }

  pipe<U>(next: Schema<U>): Schema<U> {
    return new Schema((input) => {
      const res = this._parse(input);
      return res.success ? next.safeParse(res.data) : res;
    });
  }

  optional(): Schema<T | undefined> {
    return new Schema<T | undefined>((input) =>
      input === undefined ? ok(undefined) : this._parse(input),
    );
  }

  default(value: T): Schema<T> {
    return new Schema((input) => {
      if (input !== undefined) return this._parse(input);
      const copy =
        typeof value === 'object' && value !== null ? structuredClone(value) : value;
      return ok(copy);
    });
  }
}

class StringSchema extends Schema<string> {
  private chain(step: (s: string) => SafeParseResult<string>): StringSchema {
    return new StringSchema((input) => {
      const res = this._parse(input);
      return res.success ? step(res.data) : res;
    });
  }

  trim(): StringSchema {
    return this.chain((s) => ok(s.trim()));
  }

  min(n: number): StringSchema {
    return this.chain((s) => (s.length >= n ? ok(s) : fail(`Expected length >= ${n}`)));
  }

  max(n: number): StringSchema {
    return this.chain((s) => (s.length <= n ? ok(s) : fail(`Expected length <= ${n}`)));
  }

  regex(re: RegExp): StringSchema {
    return this.chain((s) => (re.test(s) ? ok(s) : fail('Invalid format')));
  }

  startsWith(prefix: string): StringSchema {
    return this.chain((s) => (s.startsWith(prefix) ? ok(s) : fail(`Must start with ${prefix}`)));
  }
}

class NumberSchema extends Schema<number> {
  private chain(check: (n: number) => boolean, message: string): NumberSchema {
    return new NumberSchema((input) => {
      const res = this._parse(input);
      if (!res.success) return res;
      return check(res.data) ? res : fail(message);
    });
  }

  int(): NumberSchema {
    return this.chain(Number.isInteger, 'Expected integer');
  }

  min(n: number): NumberSchema {
    return this.chain((v) => v >= n, `Expected >= ${n}`);
  }

  max(n: number): NumberSchema {
    return this.chain((v) => v <= n, `Expected <= ${n}`);
  }
}

class ArraySchema<T> extends Schema<T[]> {
  max(n: number): ArraySchema<T> {
    return new ArraySchema((input) => {
      const res = this._parse(input);
      if (!res.success) return res;
      return res.data.length <= n ? res : fail(`Expected at most ${n} items`);
    });
  }
}

type Shape = Record<string, Schema<unknown>>;

type OptionalKeys<S extends Shape> = {
  [K in keyof S]: undefined extends S[K]['_output'] ? K : never;
}[keyof S];

type RequiredKeys<S extends Shape> = Exclude<keyof S, OptionalKeys<S>>;

type ObjectOutput<S extends Shape> = {
  [K in RequiredKeys<S>]: S[K]['_output'];
} & {
  [K in OptionalKeys<S>]?: Exclude<S[K]['_output'], undefined>;
};

// Flatten intersection for readable hover types
type Pretty<T> = { [K in keyof T]: T[K] } & {};

class ObjectSchema<S extends Shape> extends Schema<Pretty<ObjectOutput<S>>> {
  readonly shape: S;

  constructor(shape: S) {
    super((input) => {
      if (typeof input !== 'object' || input === null || Array.isArray(input)) {
        return fail('Expected object');
      }
      const src = input as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      const issues: SchemaIssue[] = [];
      for (const [key, field] of Object.entries(shape)) {
        const res = field.safeParse(src[key]);
        if (res.success) {
          if (res.data !== undefined) out[key] = res.data;
        } else {
          for (const issue of res.error.issues) {
            issues.push({ path: [key, ...issue.path], message: issue.message });
          }
        }
      }
      return issues.length
        ? { success: false, error: { issues } }
        : ok(out as Pretty<ObjectOutput<S>>);
    });
    this.shape = shape;
  }
}

const baseString = (): StringSchema =>
  new StringSchema((input) => (typeof input === 'string' ? ok(input) : fail('Expected string')));

export const z = {
  string: baseString,
  email: (): StringSchema =>
    baseString().regex(EMAIL_RE),
  uuid: (): StringSchema =>
    baseString().regex(UUID_RE),
  url: (opts?: { protocol?: RegExp }): StringSchema =>
    new StringSchema((input) => {
      if (typeof input !== 'string') return fail('Expected string');
      try {
        const u = new URL(input);
        const proto = u.protocol.replace(/:$/, '');
        if (opts?.protocol && !opts.protocol.test(proto)) return fail('Invalid protocol');
        return ok(input);
      } catch {
        return fail('Invalid URL');
      }
    }),
  number: (): NumberSchema =>
    new NumberSchema((input) =>
      typeof input === 'number' && Number.isFinite(input) ? ok(input) : fail('Expected number'),
    ),
  enum: <const T extends readonly [string, ...string[]]>(values: T): Schema<T[number]> =>
    new Schema((input) =>
      typeof input === 'string' && (values as readonly string[]).includes(input)
        ? ok(input as T[number])
        : fail('Invalid enum value'),
    ),
  array: <T>(item: Schema<T>): ArraySchema<T> =>
    new ArraySchema((input) => {
      if (!Array.isArray(input)) return fail('Expected array');
      const out: T[] = [];
      const issues: SchemaIssue[] = [];
      for (let i = 0; i < input.length; i++) {
        const res = item.safeParse(input[i]);
        if (res.success) out.push(res.data);
        else {
          for (const issue of res.error.issues) {
            issues.push({ path: [i, ...issue.path], message: issue.message });
          }
        }
      }
      return issues.length ? { success: false, error: { issues } } : ok(out);
    }),
  object: <S extends Shape>(shape: S): ObjectSchema<S> => new ObjectSchema(shape),
};

export type Infer<S extends Schema<unknown>> = S['_output'];
