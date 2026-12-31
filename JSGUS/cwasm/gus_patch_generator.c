/*
 * Stand-alone C99 GUS patch generator.
 *
 * This file intentionally has no dependency on the C++ generator or on a
 * third-party JSON/audio library so it can be compiled directly by emcc.
 */
#include <ctype.h>
#include <limits.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif
#define TAU (2.0 * M_PI)
#define MAX_RENDER_SAMPLES 20000000u
#define MAX_JSON_DEPTH 128

typedef enum { J_NULL, J_BOOL, J_NUMBER, J_STRING, J_ARRAY, J_OBJECT } JType;
typedef struct JVal JVal;
typedef struct JPair JPair;
struct JPair {
  char *key;
  JVal *value;
  JPair *next;
};
struct JVal {
  JType type;
  double number;
  int boolean;
  char *string;
  JVal **items;
  size_t count, capacity;
  JPair *pairs;
};
typedef struct {
  const char *text;
  size_t length, pos;
  int depth;
} Parser;
typedef struct {
  double *v;
  size_t n;
} Audio;
typedef struct {
  Audio pcm;
  size_t loopStart, loopEnd;
  int loop, rate;
  double natural;
} Rendered;
typedef struct {
  unsigned char *p;
  size_t n, cap;
} Bytes;
typedef struct {
  double start, end, peak, phase, modPhase;
  JVal *cfg;
} Tone;
typedef struct {
  double f0, f1, pitchDecay, amp, decay, phase;
} MemMode;
typedef struct {
  double frequency, phase, amp, decay;
} MetalMode;
typedef struct {
  JVal *cfg;
  Audio noise;
} NoiseLayer;

static char last_error[512];
static uint64_t rng_state = UINT64_C(0x4d595df4d0f33173);
static uint64_t rng_counter;

const char *gus_last_error(void) { return last_error; }
void gus_free(void *ptr) { free(ptr); }

static void set_error(const char *message) {
  if (!message)
    message = "Unknown generation error.";
  snprintf(last_error, sizeof(last_error), "%s", message);
}
static void set_errorf(const char *prefix, const char *value) {
  snprintf(last_error, sizeof(last_error), "%s%s", prefix, value ? value : "");
}
static void *xcalloc(size_t n, size_t s) {
  if (s && n > SIZE_MAX / s) {
    set_error("Out of memory.");
    return NULL;
  }
  void *p = calloc(n ? n : 1, s ? s : 1);
  if (!p)
    set_error("Out of memory.");
  return p;
}
static char *copy_n(const char *s, size_t n) {
  char *p = (char *)malloc(n + 1);
  if (!p) {
    set_error("Out of memory.");
    return NULL;
  }
  memcpy(p, s, n);
  p[n] = 0;
  return p;
}
static JVal *jnew(JType type) {
  JVal *v = (JVal *)xcalloc(1, sizeof(*v));
  if (v)
    v->type = type;
  return v;
}
static void jfree(JVal *v) {
  if (!v)
    return;
  if (v->type == J_STRING)
    free(v->string);
  if (v->type == J_ARRAY) {
    size_t i;
    for (i = 0; i < v->count; i++)
      jfree(v->items[i]);
    free(v->items);
  }
  if (v->type == J_OBJECT) {
    JPair *p = v->pairs, *next;
    while (p) {
      next = p->next;
      free(p->key);
      jfree(p->value);
      free(p);
      p = next;
    }
  }
  free(v);
}
static void skip_ws(Parser *p) {
  while (p->pos < p->length &&
         (p->text[p->pos] == ' ' || p->text[p->pos] == '\t' ||
          p->text[p->pos] == '\r' || p->text[p->pos] == '\n'))
    p->pos++;
}
static int parse_fail(Parser *p, const char *why) {
  snprintf(last_error, sizeof(last_error), "Invalid JSON at byte %lu: %s",
           (unsigned long)p->pos, why);
  return 0;
}
static int hex_digit(char c) {
  if (c >= '0' && c <= '9')
    return c - '0';
  if (c >= 'a' && c <= 'f')
    return c - 'a' + 10;
  if (c >= 'A' && c <= 'F')
    return c - 'A' + 10;
  return -1;
}
static int utf8(char **out, size_t *n, size_t *cap, unsigned cp) {
  unsigned char b[4];
  size_t k, i;
  if (cp <= 0x7f) {
    b[0] = (unsigned char)cp;
    k = 1;
  } else if (cp <= 0x7ff) {
    b[0] = (unsigned char)(0xc0 | (cp >> 6));
    b[1] = (unsigned char)(0x80 | (cp & 63));
    k = 2;
  } else if (cp <= 0xffff) {
    b[0] = (unsigned char)(0xe0 | (cp >> 12));
    b[1] = (unsigned char)(0x80 | ((cp >> 6) & 63));
    b[2] = (unsigned char)(0x80 | (cp & 63));
    k = 3;
  } else {
    b[0] = (unsigned char)(0xf0 | (cp >> 18));
    b[1] = (unsigned char)(0x80 | ((cp >> 12) & 63));
    b[2] = (unsigned char)(0x80 | ((cp >> 6) & 63));
    b[3] = (unsigned char)(0x80 | (cp & 63));
    k = 4;
  }
  if (*n + k + 1 > *cap) {
    size_t nc = *cap ? *cap * 2 : 32;
    while (nc < *n + k + 1)
      nc *= 2;
    char *q = (char *)realloc(*out, nc);
    if (!q) {
      set_error("Out of memory.");
      return 0;
    }
    *out = q;
    *cap = nc;
  }
  for (i = 0; i < k; i++)
    (*out)[(*n)++] = (char)b[i];
  return 1;
}
static int read_hex4(Parser *p, unsigned *out) {
  unsigned x = 0;
  int i, d;
  for (i = 0; i < 4; i++) {
    if (p->pos >= p->length)
      return parse_fail(p, "Incomplete Unicode escape");
    d = hex_digit(p->text[p->pos++]);
    if (d < 0)
      return parse_fail(p, "Invalid Unicode escape");
    x = (x << 4) | (unsigned)d;
  }
  *out = x;
  return 1;
}
static char *parse_string(Parser *p) {
  char *out = NULL;
  size_t n = 0, cap = 0;
  if (p->text[p->pos++] != '"') {
    parse_fail(p, "Expected a string");
    return NULL;
  }
  while (p->pos < p->length) {
    unsigned char c = (unsigned char)p->text[p->pos++];
    if (c == '"') {
      if (!out)
        out = copy_n("", 0);
      else {
        if (n + 1 > cap) {
          char *q = (char *)realloc(out, n + 1);
          if (!q) {
            free(out);
            set_error("Out of memory.");
            return NULL;
          }
          out = q;
        }
        out[n] = 0;
      }
      return out;
    }
    if (c < 0x20) {
      free(out);
      parse_fail(p, "Unescaped control character in string");
      return NULL;
    }
    if (c == '\\') {
      unsigned cp, low;
      if (p->pos >= p->length) {
        free(out);
        parse_fail(p, "Incomplete string escape");
        return NULL;
      }
      c = (unsigned char)p->text[p->pos++];
      if (c == '"' || c == '\\' || c == '/') {
      } else if (c == 'b')
        c = '\b';
      else if (c == 'f')
        c = '\f';
      else if (c == 'n')
        c = '\n';
      else if (c == 'r')
        c = '\r';
      else if (c == 't')
        c = '\t';
      else if (c == 'u') {
        if (!read_hex4(p, &cp)) {
          free(out);
          return NULL;
        }
        if (cp >= 0xd800 && cp <= 0xdbff) {
          if (p->pos + 2 > p->length || p->text[p->pos++] != '\\' ||
              p->text[p->pos++] != 'u' || !read_hex4(p, &low) || low < 0xdc00 ||
              low > 0xdfff) {
            free(out);
            parse_fail(p, "Invalid surrogate pair");
            return NULL;
          }
          cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        } else if (cp >= 0xdc00 && cp <= 0xdfff) {
          free(out);
          parse_fail(p, "Unexpected low surrogate");
          return NULL;
        }
        if (!utf8(&out, &n, &cap, cp)) {
          free(out);
          return NULL;
        }
        continue;
      } else {
        free(out);
        parse_fail(p, "Invalid string escape");
        return NULL;
      }
    }
    if (n + 2 > cap) {
      size_t nc = cap ? cap * 2 : 32;
      char *q;
      while (nc < n + 2)
        nc *= 2;
      q = (char *)realloc(out, nc);
      if (!q) {
        free(out);
        set_error("Out of memory.");
        return NULL;
      }
      out = q;
      cap = nc;
    }
    out[n++] = (char)c;
  }
  free(out);
  parse_fail(p, "Unterminated string");
  return NULL;
}
static JVal *parse_value(Parser *p);
static JVal *parse_array(Parser *p) {
  JVal *a = jnew(J_ARRAY);
  if (!a)
    return NULL;
  p->pos++;
  skip_ws(p);
  if (p->pos < p->length && p->text[p->pos] == ']') {
    p->pos++;
    return a;
  }
  for (;;) {
    JVal *v = parse_value(p);
    if (!v) {
      jfree(a);
      return NULL;
    }
    if (a->count == a->capacity) {
      size_t nc = a->capacity ? a->capacity * 2 : 8;
      JVal **q = (JVal **)realloc(a->items, nc * sizeof(*q));
      if (!q) {
        jfree(v);
        jfree(a);
        set_error("Out of memory.");
        return NULL;
      }
      a->items = q;
      a->capacity = nc;
    }
    a->items[a->count++] = v;
    skip_ws(p);
    if (p->pos >= p->length) {
      jfree(a);
      parse_fail(p, "Unterminated array");
      return NULL;
    }
    if (p->text[p->pos] == ']') {
      p->pos++;
      return a;
    }
    if (p->text[p->pos++] != ',') {
      jfree(a);
      parse_fail(p, "Expected ',' or ']'");
      return NULL;
    }
    skip_ws(p);
  }
}
static JVal *parse_object(Parser *p) {
  JVal *o = jnew(J_OBJECT);
  if (!o)
    return NULL;
  p->pos++;
  skip_ws(p);
  if (p->pos < p->length && p->text[p->pos] == '}') {
    p->pos++;
    return o;
  }
  for (;;) {
    char *key;
    JPair *q;
    JVal *v;
    if (p->pos >= p->length || p->text[p->pos] != '"') {
      jfree(o);
      parse_fail(p, "Expected an object key");
      return NULL;
    }
    key = parse_string(p);
    if (!key) {
      jfree(o);
      return NULL;
    }
    for (q = o->pairs; q; q = q->next)
      if (!strcmp(q->key, key)) {
        free(key);
        jfree(o);
        parse_fail(p, "Duplicate object key");
        return NULL;
      }
    skip_ws(p);
    if (p->pos >= p->length || p->text[p->pos++] != ':') {
      free(key);
      jfree(o);
      parse_fail(p, "Expected ':' after object key");
      return NULL;
    }
    skip_ws(p);
    v = parse_value(p);
    if (!v) {
      free(key);
      jfree(o);
      return NULL;
    }
    q = (JPair *)xcalloc(1, sizeof(*q));
    if (!q) {
      free(key);
      jfree(v);
      jfree(o);
      return NULL;
    }
    q->key = key;
    q->value = v;
    if (!o->pairs)
      o->pairs = q;
    else {
      JPair *t = o->pairs;
      while (t->next)
        t = t->next;
      t->next = q;
    }
    o->count++;
    skip_ws(p);
    if (p->pos >= p->length) {
      jfree(o);
      parse_fail(p, "Unterminated object");
      return NULL;
    }
    if (p->text[p->pos] == '}') {
      p->pos++;
      return o;
    }
    if (p->text[p->pos++] != ',') {
      jfree(o);
      parse_fail(p, "Expected ',' or '}'");
      return NULL;
    }
    skip_ws(p);
  }
}
static JVal *parse_value(Parser *p) {
  JVal *v;
  size_t start;
  char *end;
  double d;
  skip_ws(p);
  if (p->depth++ >= MAX_JSON_DEPTH) {
    p->depth--;
    parse_fail(p, "Nesting limit exceeded");
    return NULL;
  }
  if (p->pos >= p->length) {
    p->depth--;
    parse_fail(p, "Expected a value");
    return NULL;
  }
  if (p->text[p->pos] == '{')
    v = parse_object(p);
  else if (p->text[p->pos] == '[')
    v = parse_array(p);
  else if (p->text[p->pos] == '"') {
    char *s = parse_string(p);
    v = s ? jnew(J_STRING) : NULL;
    if (v)
      v->string = s;
  } else if (p->text[p->pos] == 't' && p->pos + 4 <= p->length &&
             !memcmp(p->text + p->pos, "true", 4)) {
    p->pos += 4;
    v = jnew(J_BOOL);
    if (v)
      v->boolean = 1;
  } else if (p->text[p->pos] == 'f' && p->pos + 5 <= p->length &&
             !memcmp(p->text + p->pos, "false", 5)) {
    p->pos += 5;
    v = jnew(J_BOOL);
  } else if (p->text[p->pos] == 'n' && p->pos + 4 <= p->length &&
             !memcmp(p->text + p->pos, "null", 4)) {
    p->pos += 4;
    v = jnew(J_NULL);
  } else {
    start = p->pos;
    if (p->text[p->pos] == '-')
      p->pos++;
    if (p->pos >= p->length) {
      p->depth--;
      parse_fail(p, "Expected a number");
      return NULL;
    }
    if (p->text[p->pos] == '0') {
      p->pos++;
      if (p->pos < p->length && isdigit((unsigned char)p->text[p->pos])) {
        p->depth--;
        parse_fail(p, "Leading zero in number");
        return NULL;
      }
    } else if (p->text[p->pos] >= '1' && p->text[p->pos] <= '9') {
      while (p->pos < p->length && isdigit((unsigned char)p->text[p->pos]))
        p->pos++;
    } else {
      p->depth--;
      parse_fail(p, "Expected a value");
      return NULL;
    }
    if (p->pos < p->length && p->text[p->pos] == '.') {
      p->pos++;
      if (p->pos >= p->length || !isdigit((unsigned char)p->text[p->pos])) {
        p->depth--;
        parse_fail(p, "Expected digits after decimal point");
        return NULL;
      }
      while (p->pos < p->length && isdigit((unsigned char)p->text[p->pos]))
        p->pos++;
    }
    if (p->pos < p->length &&
        (p->text[p->pos] == 'e' || p->text[p->pos] == 'E')) {
      p->pos++;
      if (p->pos < p->length &&
          (p->text[p->pos] == '+' || p->text[p->pos] == '-'))
        p->pos++;
      if (p->pos >= p->length || !isdigit((unsigned char)p->text[p->pos])) {
        p->depth--;
        parse_fail(p, "Expected exponent digits");
        return NULL;
      }
      while (p->pos < p->length && isdigit((unsigned char)p->text[p->pos]))
        p->pos++;
    }
    {
      char *tmp = copy_n(p->text + start, p->pos - start);
      if (!tmp) {
        p->depth--;
        return NULL;
      }
      d = strtod(tmp, &end);
      if (*end || !isfinite(d)) {
        free(tmp);
        p->depth--;
        parse_fail(p, "Number is outside the finite range");
        return NULL;
      }
      free(tmp);
    }
    v = jnew(J_NUMBER);
    if (v)
      v->number = d;
  }
  p->depth--;
  return v;
}
static JVal *json_parse(const char *s, size_t n) {
  Parser p;
  JVal *v;
  p.text = s;
  p.length = n;
  p.pos = 0;
  p.depth = 0;
  skip_ws(&p);
  v = parse_value(&p);
  if (!v)
    return NULL;
  skip_ws(&p);
  if (p.pos != n) {
    jfree(v);
    parse_fail(&p, "Unexpected trailing content");
    return NULL;
  }
  return v;
}
static JVal *field(const JVal *v, const char *key) {
  JPair *p;
  if (!v || v->type != J_OBJECT)
    return NULL;
  for (p = v->pairs; p; p = p->next)
    if (!strcmp(p->key, key))
      return p->value;
  return NULL;
}
static int has(const JVal *v, const char *k) { return field(v, k) != NULL; }
static double num(const JVal *v, double fallback) {
  return v && v->type == J_NUMBER ? v->number : fallback;
}
static int boolean(const JVal *v, int fallback) {
  return v && v->type == J_BOOL ? v->boolean : fallback;
}
static const char *str(const JVal *v, const char *fallback) {
  return v && v->type == J_STRING ? v->string : fallback;
}
static int truth(const JVal *v) {
  if (!v || v->type == J_NULL)
    return 0;
  if (v->type == J_BOOL)
    return v->boolean;
  if (v->type == J_NUMBER)
    return v->number != 0;
  if (v->type == J_STRING)
    return v->string && *v->string;
  if (v->type == J_ARRAY || v->type == J_OBJECT)
    return v->count != 0;
  return 0;
}
static double fn(const JVal *v, const char *k, double d) {
  return num(field(v, k), d);
}
static int ft(const JVal *v, const char *k) { return boolean(field(v, k), 0); }
static double clampd(double x, double a, double b) {
  return x < a ? a : (x > b ? b : x);
}
static size_t round_size(double x) {
  if (!isfinite(x) || x < 0 || x > (double)SIZE_MAX) {
    set_error("Calculated sample position is invalid.");
    return 0;
  }
  return (size_t)floor(x + 0.5);
}
static int valid_positive(double x) { return isfinite(x) && x > 0; }
static double round_js(double x) { return floor(x + 0.5); }
static double rand01(void) {
  rng_state ^= rng_state >> 12;
  rng_state ^= rng_state << 25;
  rng_state ^= rng_state >> 27;
  return (double)((rng_state * UINT64_C(2685821657736338717)) >> 11) *
         (1.0 / 9007199254740992.0);
}
static Audio audio_new(size_t n) {
  Audio a;
  a.n = n;
  a.v = (double *)xcalloc(n, sizeof(double));
  if (!a.v)
    a.n = 0;
  return a;
}
static void audio_free(Audio *a) {
  if (a && a->v) {
    free(a->v);
    a->v = NULL;
    a->n = 0;
  }
}
static double normalize(Audio *a, double target) {
  size_t i;
  double peak = 0;
  for (i = 0; i < a->n; i++)
    if (fabs(a->v[i]) > peak)
      peak = fabs(a->v[i]);
  if (peak > 0)
    for (i = 0; i < a->n; i++)
      a->v[i] *= target / peak;
  return peak;
}
static void fade_in(Audio *a, size_t len) {
  size_t i, n = len < a->n ? len : a->n;
  if (!len)
    return;
  for (i = 0; i < n; i++)
    a->v[i] *= (double)i / len;
}
static void fade_out(Audio *a, size_t len) {
  size_t i, n = len < a->n ? len : a->n;
  if (!n)
    return;
  for (i = 0; i < n; i++)
    a->v[a->n - 1 - i] *= (double)i / n;
}
static void highpass(Audio *a, double cutoff, int sr) {
  size_t i;
  double rc, dt, k, pi = 0, po = 0;
  if (cutoff <= 0 || sr <= 0)
    return;
  rc = 1 / (TAU * cutoff);
  dt = 1.0 / sr;
  k = rc / (rc + dt);
  for (i = 0; i < a->n; i++) {
    double x = a->v[i], y = k * (po + x - pi);
    pi = x;
    po = y;
    a->v[i] = y;
  }
}
static void lowpass(Audio *a, double cutoff, int sr) {
  size_t i;
  double rc, dt, k, prev = 0;
  if (cutoff <= 0 || sr <= 0)
    return;
  rc = 1 / (TAU * cutoff);
  dt = 1.0 / sr;
  k = dt / (rc + dt);
  for (i = 0; i < a->n; i++) {
    prev += k * (a->v[i] - prev);
    a->v[i] = prev;
  }
}
static Audio noise_make(size_t n, const char *kind) {
  Audio a = audio_new(n);
  size_t i;
  double state[7] = {0}, last = 0;
  static const double c[] = {.99886, .99332, .969, .8665, .55, -.7616},
                      s[] = {.0555179, .0750759, .153852,
                             .3104856, .5329522, -.016898};
  if (!a.v)
    return a;
  for (i = 0; i < n; i++) {
    double w = rand01() * 2 - 1;
    if (!strcmp(kind, "pink")) {
      double sum = 0;
      int j;
      for (j = 0; j < 6; j++) {
        state[j] = c[j] * state[j] + s[j] * w;
        sum += state[j];
      }
      a.v[i] = (sum + state[6] + w * .5362) * .11;
      state[6] = w * .115926;
    } else if (!strcmp(kind, "brown")) {
      last = (last + .02 * w) / 1.02;
      a.v[i] = last * 3.5;
    } else
      a.v[i] = w;
  }
  return a;
}
static void peak_filter(Audio *a, double freq, double q, double gain, int sr) {
  size_t i;
  double w, alpha, A, a0, b0, b1, b2, a1, a2, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  if (freq == 0 || freq >= sr * .49)
    return;
  w = TAU * freq / sr;
  alpha = sin(w) / (2 * fmax(.1, q == 0 ? 1 : q));
  A = pow(10, gain / 40);
  a0 = 1 + alpha / A;
  b0 = (1 + alpha * A) / a0;
  b1 = -2 * cos(w) / a0;
  b2 = (1 - alpha * A) / a0;
  a1 = -2 * cos(w) / a0;
  a2 = (1 - alpha / A) / a0;
  for (i = 0; i < a->n; i++) {
    double x = a->v[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    a->v[i] = y;
  }
}
static int eq(Audio *a, const JVal *g, int sr) {
  static const double bands[10] = {31,   63,   125,  250,  500,
                                   1000, 2000, 4000, 8000, 16000};
  double gains[10];
  int has_nonzero_gain = 0;
  size_t i;
  if (!g || g->type != J_ARRAY || g->count != 10) {
    set_error(
        "Graphic equalizer must contain 10 gains between -12 and +12 dB.");
    return 0;
  }
  for (i = 0; i < 10; i++) {
    double d = num(g->items[i], NAN);
    if (!isfinite(d) || d < -12 || d > 12) {
      set_error(
          "Graphic equalizer must contain 10 gains between -12 and +12 dB.");
      return 0;
    }
    gains[i] = d;
    if (d != 0)
      has_nonzero_gain = 1;
  }
  if (!has_nonzero_gain)
    return 1;
  for (i = 0; i < 10; i++) {
    if (gains[i] != 0)
      peak_filter(a, bands[i], 1.4, gains[i], sr);
  }
  return 1;
}
static int formants(Audio *a, const JVal *f, int sr) {
  size_t i;
  if (!f || f->type != J_ARRAY) {
    set_error("Formants must be an array.");
    return 0;
  }
  for (i = 0; i < f->count; i++)
    peak_filter(a, fn(f->items[i], "frequency", 0),
                fn(f->items[i], "qualityFactor", 0), fn(f->items[i], "gain", 0),
                sr);
  return 1;
}
static void brightness(Audio *a, double start, double end, int sr) {
  size_t i;
  double prev = 0, lr;
  if (!a->n || start == 0 || end == 0)
    return;
  lr = log(end / start);
  for (i = 0; i < a->n; i++) {
    double pos = a->n > 1 ? (double)i / (a->n - 1) : 0,
           f = clampd(start * exp(lr * pos), 20, sr * .49), rc = 1 / (TAU * f),
           dt = 1.0 / sr, k = dt / (rc + dt);
    prev += k * (a->v[i] - prev);
    a->v[i] = prev;
  }
}
static void softclip(Audio *a, double drive) {
  size_t i;
  double n;
  if (drive <= 0)
    return;
  n = tanh(drive);
  for (i = 0; i < a->n; i++)
    a->v[i] = tanh(a->v[i] * drive) / n;
}
static int amp_tone_gain(const JVal *c, const char *key, double *gain) {
  JVal *value = field(c, key);
  if (!value) {
    *gain = 0;
    return 1;
  }
  *gain = num(value, NAN);
  if (!isfinite(*gain) || *gain < -12 || *gain > 12) {
    set_error("Guitar amplifier tone gains must be finite numbers from -12 to 12 dB.");
    return 0;
  }
  return 1;
}
static void guitar_amp(Audio *a, const JVal *c, int sr) {
  size_t i;
  double ch, range, pre, drive, bias, mix, clip, bo, cb, cut, presence = 0,
      bass, middle, treble, midFrequency;
  JVal *presenceValue, *midFrequencyValue;
  if (!c || c->type != J_OBJECT) {
    set_error("Guitar amplifier configuration must be an object.");
    return;
  }
  if (field(c, "enabled") && field(c, "enabled")->type == J_BOOL &&
      !ft(c, "enabled"))
    return;
  ch = fn(c, "character", .5);
  if (ch < 0 || ch > 1) {
    set_error("Guitar amplifier character must be a number from 0 to 1.");
    return;
  }
  presenceValue = field(c, "presence");
  if (presenceValue) {
    presence = num(presenceValue, NAN);
    if (!isfinite(presence) || presence < -12 || presence > 12) {
      set_error("Guitar amplifier presence must be a finite number from -12 to 12 dB.");
      return;
    }
  }
  if (!amp_tone_gain(c, "bass", &bass) ||
      !amp_tone_gain(c, "middle", &middle) ||
      !amp_tone_gain(c, "treble", &treble))
    return;
  midFrequencyValue = field(c, "midFrequency");
  midFrequency = num(midFrequencyValue, 850);
  if (midFrequencyValue &&
      (midFrequencyValue->type != J_NUMBER || !isfinite(midFrequency) ||
       midFrequency < 400 || midFrequency > 2500)) {
    set_error("Guitar amplifier midFrequency must be a finite number from 400 to 2500 Hz.");
    return;
  }
  range = (ch - .5) * 2;
  pre = fn(c, "preampCutoff", 0) * pow(2, range * .55);
  if (pre > 0)
    highpass(a, pre, sr);
  drive = fmax(.1, fn(c, "drive", 1)) * pow(2, range * 1.5);
  bias = fn(c, "bias", 0);
  mix = clampd(fn(c, "mix", 1) + range * .15, 0, 1);
  clip = clampd(fn(c, "clip", 0) + range * .22, 0, 1);
  bo = tanh(bias * drive);
  cb = clampd(bias * drive, -1, 1);
  for (i = 0; i < a->n; i++) {
    double dry = a->v[i], v = (dry + bias) * drive,
           d = (tanh(v) - bo) * (1 - clip) + (clampd(v, -1, 1) - cb) * clip;
    a->v[i] = dry * (1 - mix) + d * mix;
  }
  cut = fn(c, "cabinetCutoff", 0) * pow(2, range * .75);
  if (cut > 0)
    lowpass(a, cut, sr);
  if (bass != 0)
    peak_filter(a, 120, .7, bass, sr);
  if (middle != 0)
    peak_filter(a, midFrequency, .8, middle, sr);
  if (treble != 0)
    peak_filter(a, 6000, .7, treble, sr);
  if (presence != 0)
    peak_filter(a, 3500, .8, presence, sr);
}
static Audio band_noise(size_t n, double center, double q, int sr,
                        const char *kind) {
  Audio a = noise_make(n, kind);
  size_t i;
  double w, alpha, a0, b0, b2, a1, a2, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  if (!a.v)
    return a;
  center = clampd(center, 1, sr * .49);
  w = TAU * center / sr;
  alpha = sin(w) / (2 * fmax(.1, q == 0 ? 1 : q));
  a0 = 1 + alpha;
  b0 = alpha / a0;
  b2 = -alpha / a0;
  a1 = -2 * cos(w) / a0;
  a2 = (1 - alpha) / a0;
  for (i = 0; i < n; i++) {
    double x = a.v[i], y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    a.v[i] = y;
  }
  return a;
}
static int append_bytes(Bytes *b, const void *p, size_t n) {
  if (n > SIZE_MAX - b->n) {
    set_error("Patch exceeds the format size limit.");
    return 0;
  }
  if (b->n + n > b->cap) {
    size_t nc = b->cap ? b->cap : 512;
    while (nc < b->n + n) {
      if (nc > SIZE_MAX / 2) {
        set_error("Patch exceeds the format size limit.");
        return 0;
      }
      nc *= 2;
    }
    unsigned char *q = (unsigned char *)realloc(b->p, nc);
    if (!q) {
      set_error("Out of memory.");
      return 0;
    }
    b->p = q;
    b->cap = nc;
  }
  memcpy(b->p + b->n, p, n);
  b->n += n;
  return 1;
}
static int b8(Bytes *b, uint32_t x) {
  unsigned char q = (unsigned char)x;
  return append_bytes(b, &q, 1);
}
static int b16(Bytes *b, uint32_t x) { return b8(b, x) && b8(b, x >> 8); }
static int b32(Bytes *b, uint64_t x) {
  return b8(b, (uint32_t)x) && b8(b, (uint32_t)(x >> 8)) &&
         b8(b, (uint32_t)(x >> 16)) && b8(b, (uint32_t)(x >> 24));
}
static int fixed(Bytes *b, const char *s, size_t n) {
  size_t i;
  for (i = 0; i < n; i++) {
    unsigned char c = (s && i < strlen(s)) ? (unsigned char)s[i] : 0;
    if (c >= 128)
      c = '?';
    if (!b8(b, c))
      return 0;
  }
  return 1;
}
static double midi_freq(double pitch) {
  return 440 * pow(2, (pitch - 69) / 12);
}
static double layer_weight(double f) {
  double p;
  if (f <= 130.81278265)
    return 1;
  if (f >= 261.6255653)
    return 0;
  p = log(f / 130.81278265) / log(2);
  return 1 - p * p * (3 - 2 * p);
}
static double low_layer_gain(const JVal *p) {
  JVal *v = field(p, "lowRegisterLayer");
  double x;
  if (!v || v->type == J_NULL)
    return 0;
  x = num(v, NAN);
  if (!isfinite(x) || x < 0 || x > 1) {
    set_error("Low-register layer gain must be a number from 0 to 1.");
    return 0;
  }
  return x;
}
static int apply_low_harmonics(const JVal *p, double **h, size_t *n,
                               double weight) {
  JVal *v = field(p, "lowRegisterHarmonics");
  double *out;
  size_t i, m;
  if (!v || v->type == J_NULL)
    return 1;
  if (v->type != J_ARRAY || v->count == 0) {
    set_error("Low-register harmonics must be a non-empty array of "
              "non-negative numbers.");
    return 0;
  }
  m = v->count > *n ? v->count : *n;
  out = (double *)xcalloc(m, sizeof(double));
  if (!out)
    return 0;
  for (i = 0; i < v->count; i++) {
    double z = num(v->items[i], NAN);
    if (!isfinite(z) || z < 0) {
      free(out);
      set_error("Low-register harmonics must be a non-empty array of "
                "non-negative numbers.");
      return 0;
    }
    out[i] = z * weight;
  }
  for (i = 0; i < *n; i++)
    out[i] += (*h)[i] * (1 - weight);
  free(*h);
  *h = out;
  *n = m;
  return 1;
}
static double low_register_decay(const JVal *p, double fallback,
                                 double weight) {
  JVal *v = field(p, "lowRegisterDecay");
  double decay;
  if (!v || v->type == J_NULL)
    return fallback;
  decay = num(v, NAN);
  if (!isfinite(decay) || decay < 0) {
    set_error("Low-register decay must be a finite non-negative number.");
    return fallback;
  }
  return fallback * (1 - weight) + decay * weight;
}
static int check_length(size_t n) {
  if (!n || n > MAX_RENDER_SAMPLES) {
    set_error("Rendered sample length is invalid or too large.");
    return 0;
  }
  return 1;
}

static double smoothstep(double x) {
  x = clampd(x, 0, 1);
  return x * x * (3 - 2 * x);
}
static Audio build_noise_layer(const JVal *c, size_t n, int sr, double scale) {
  const char *kind = str(field(c, "type"), "white");
  JVal *bp = field(c, "bandpass");
  if (truth(bp))
    return band_noise(n, fn(bp, "center", 0) * scale,
                      fn(bp, "qualityFactor", 1), sr, kind);
  return noise_make(n, kind);
}
static double noise_layer_at(const NoiseLayer *l, double t, int sr) {
  double amp = fn(l->cfg, "amplitude", 0), attack = fn(l->cfg, "attack", 0),
         decay = fn(l->cfg, "decay", .1);
  size_t i;
  if (!l->noise.n || amp == 0)
    return 0;
  i = (size_t)floor(t * sr);
  if (i >= l->noise.n)
    i = l->noise.n - 1;
  return l->noise.v[i] * amp *
         smoothstep(attack > 0 ? fmin(1, t / attack) : 1) *
         exp(-t / (decay == 0 ? .1 : decay));
}
static double impact_at(const NoiseLayer *l, double t, int sr) {
  double elapsed = t - fn(l->cfg, "delay", 0),
         duration = fn(l->cfg, "duration", .06),
         decay = fn(l->cfg, "decay", .015), amp = fn(l->cfg, "amplitude", 1);
  size_t i;
  if (duration == 0)
    duration = .06;
  if (elapsed < 0 || elapsed >= duration || !l->noise.n)
    return 0;
  i = (size_t)floor(elapsed * sr);
  if (i >= l->noise.n)
    i = l->noise.n - 1;
  if (amp == 0)
    amp = 1;
  if (decay == 0)
    decay = .015;
  return l->noise.v[i] * amp * exp(-elapsed / decay);
}
static int add_noise_clap(Audio *out, const Audio *banks,
                          const double *amplitudes, size_t bankCount,
                          size_t start, int sr, double intensity) {
  double fd = .004 + rand01() * .009, rd = .018 + rand01() * .045;
  size_t size = round_size(sr * (.008 + rand01() * .045));
  size_t attack = round_size(sr * (.0004 + rand01() * .0012)), *offsets;
  size_t i, j;
  if (attack < 1)
    attack = 1;
  offsets = (size_t *)xcalloc(bankCount, sizeof(size_t));
  if (!offsets)
    return 0;
  for (i = 0; i < bankCount; i++)
    offsets[i] = banks[i].n ? (size_t)(rand01() * banks[i].n) : 0;
  for (j = 0; j < size && start + j < out->n; j++) {
    double t = (double)j / sr,
           envelope = fmin(1, (double)j / attack) *
                      (.72 * exp(-t / fd) + .28 * exp(-t / rd)),
           mixed = 0;
    for (i = 0; i < bankCount; i++)
      if (banks[i].n)
        mixed += banks[i].v[(offsets[i] + j) % banks[i].n] * amplitudes[i];
    out->v[start + j] += mixed * envelope * intensity;
  }
  free(offsets);
  return 1;
}

/* Percussive synth used both by drum presets and melodic renderMode="drum". */
static Rendered render_drum(const JVal *p, int sr, double frequency_scale,
                            double duration_override, int use_override) {
  Rendered r;
  size_t i, j, n;
  double duration, attack = 0, onsetDelay = 0;
  size_t onsetDelaySamples, renderedLength;
  JVal *env = field(p, "envelope"), *tv = field(p, "tones"),
       *mv = field(p, "membrane"), *metal = field(p, "metallic");
  Tone *tones = NULL;
  size_t nt = 0;
  MemMode *mem = NULL;
  size_t nm = 0;
  MetalMode *mm = NULL;
  size_t nmm = 0;
  NoiseLayer *imp = NULL, *layers = NULL;
  size_t ni = 0, nl = 0;
  NoiseLayer noise;
  int has_noise = 0;
  Audio bursts = {0, 0};
  memset(&r, 0, sizeof(r));
  r.rate = sr;
  if (sr <= 0) {
    set_error("Sample rate must be positive.");
    return r;
  }
  if (env && env->type != J_OBJECT && env->type != J_NULL) {
    set_error("Drum envelope must be an object.");
    return r;
  }
  if (field(env, "attack") && field(env, "attack")->type != J_NULL) {
    attack = num(field(env, "attack"), NAN);
    if (!isfinite(attack) || attack < 0) {
      set_error("Drum envelope attack must be a finite non-negative number.");
      return r;
    }
  }
  if (field(p, "onsetDelay") && field(p, "onsetDelay")->type != J_NULL) {
    onsetDelay = num(field(p, "onsetDelay"), NAN);
    if (!isfinite(onsetDelay) || onsetDelay < 0) {
      set_error("Drum onset delay must be a finite non-negative number.");
      return r;
    }
  }
  duration = use_override ? duration_override : fn(p, "duration", .5);
  if (duration == 0)
    duration = .5;
  if (!isfinite(duration) || duration < 0 ||
      !check_length(round_size(sr * duration)))
    return r;
  n = round_size(sr * duration);
  onsetDelaySamples = round_size(sr * onsetDelay);
  if (last_error[0])
    return r;
  if (onsetDelaySamples > 20000000 - n) {
    set_error("Rendered sample length is invalid or too large.");
    return r;
  }
  renderedLength = n + onsetDelaySamples;
  r.pcm = audio_new(n);
  if (!r.pcm.v)
    return r;
  if (tv && tv->type == J_ARRAY && tv->count) {
    nt = tv->count;
    tones = (Tone *)xcalloc(nt, sizeof(Tone));
    if (!tones)
      goto fail;
    for (i = 0; i < nt; i++) {
      JVal *c = tv->items[i];
      tones[i].cfg = c;
      tones[i].start = fn(c, "startFrequency", 0) * frequency_scale;
      tones[i].end = fn(c, "endFrequency", 0) * frequency_scale;
      tones[i].peak = num(field(c, "peakFrequency"), NAN) * frequency_scale;
    }
  }
  if (truth(mv)) {
    static const double ratios[] = {1,     1.593, 2.136, 2.295,
                                    2.653, 2.917, 3.156},
                        amps[] = {1, .55, .3, .2, .13, .08, .05},
                        decays[] = {1, .75, .55, .45, .35, .28, .22};
    JVal *mods = field(mv, "modes");
    double base = fn(mv, "frequency", 200), pd = fn(mv, "pitchDecay", .05),
           dec = fn(mv, "decay", .4);
    nm = mods && mods->type == J_ARRAY && mods->count ? mods->count : 7;
    mem = (MemMode *)xcalloc(nm, sizeof(MemMode));
    if (!mem)
      goto fail;
    for (i = 0; i < nm; i++) {
      JVal *c = (mods && mods->type == J_ARRAY && mods->count) ? mods->items[i]
                                                               : NULL;
      double ratio = c ? fn(c, "ratio", 1) : ratios[i],
             srati = c ? fn(c, "startRatio", 1.2) : 1.2;
      mem[i].f1 = base * ratio;
      mem[i].f0 = base * ratio * (srati == 0 ? 1.2 : srati);
      mem[i].pitchDecay = pd == 0 ? .05 : pd;
      mem[i].amp = c ? fn(c, "amplitude", 0) : amps[i];
      mem[i].decay =
          (dec == 0 ? .4 : dec) * (c ? fn(c, "decay", 1) : decays[i]);
    }
  }
  if (truth(metal)) {
    static const double ratios[] = {1,    1.34, 1.71, 2.04, 2.42,
                                    2.83, 3.17, 3.62, 4.15, 4.68};
    JVal *mods = field(metal, "modes"), *parts = field(metal, "partials");
    double base = fn(metal, "baseFreq", 400), dec = fn(metal, "decay", .3),
           amp = fn(metal, "amplitude", .5);
    nmm = (mods && mods->type == J_ARRAY && mods->count)
              ? mods->count
              : ((parts && parts->type == J_ARRAY) ? parts->count : 10);
    mm = (MetalMode *)xcalloc(nmm, sizeof(MetalMode));
    if (!mm)
      goto fail;
    for (i = 0; i < nmm; i++) {
      double ratio;
      if (mods && mods->type == J_ARRAY && mods->count) {
        JVal *c = mods->items[i];
        mm[i].frequency = base * fn(c, "ratio", 0);
        mm[i].amp = fn(c, "amplitude", 0);
        mm[i].decay = fn(c, "decay", 0);
      } else {
        ratio = parts && parts->type == J_ARRAY ? num(parts->items[i], 0)
                                                : ratios[i < 10 ? i : 9];
        mm[i].frequency = base * ratio;
        mm[i].amp = amp / (1 + i * .35);
        mm[i].decay = dec / (1 + i * .25);
      }
      mm[i].phase = ft(metal, "randomPhase") ? rand01() : 0;
    }
  }
  if (field(p, "impacts") && field(p, "impacts")->type == J_ARRAY) {
    JVal *a = field(p, "impacts");
    ni = a->count;
    imp = (NoiseLayer *)xcalloc(ni, sizeof(NoiseLayer));
    if (!imp)
      goto fail;
    for (i = 0; i < ni; i++) {
      imp[i].cfg = a->items[i];
      imp[i].noise = build_noise_layer(a->items[i], n, sr, 1);
      if (!imp[i].noise.v)
        goto fail;
    }
  } else if (truth(field(p, "impact"))) {
    ni = 1;
    imp = (NoiseLayer *)xcalloc(1, sizeof(NoiseLayer));
    if (!imp)
      goto fail;
    imp[0].cfg = field(p, "impact");
    imp[0].noise = build_noise_layer(imp[0].cfg, n, sr, 1);
    if (!imp[0].noise.v)
      goto fail;
  }
  memset(&noise, 0, sizeof(noise));
  if (truth(field(p, "noise"))) {
    noise.cfg = field(p, "noise");
    noise.noise = build_noise_layer(noise.cfg, n, sr, frequency_scale);
    if (!noise.noise.v)
      goto fail;
    has_noise = 1;
  }
  if (field(p, "noiseLayers") && field(p, "noiseLayers")->type == J_ARRAY) {
    JVal *a = field(p, "noiseLayers");
    nl = a->count;
    layers = (NoiseLayer *)xcalloc(nl, sizeof(NoiseLayer));
    if (!layers)
      goto fail;
    for (i = 0; i < nl; i++) {
      layers[i].cfg = a->items[i];
      layers[i].noise = build_noise_layer(a->items[i], n, sr, 1);
      if (!layers[i].noise.v)
        goto fail;
    }
  }
  if (truth(field(p, "noiseBursts"))) {
    JVal *bc = field(p, "noiseBursts"), *bands = field(bc, "bands");
    size_t nb = (bands && bands->type == J_ARRAY) ? bands->count : 4, k;
    Audio *bank;
    double *amp;
    size_t bl = round_size(sr * .08);
    if (bl < 256)
      bl = 256;
    static const double centers[] = {900, 1800, 3400, 6500},
                        qs[] = {.7, .75, .8, .7}, amps[] = {.31, .69, .60, .24};
    bursts = audio_new(n);
    bank = (Audio *)xcalloc(nb, sizeof(Audio));
    amp = (double *)xcalloc(nb, sizeof(double));
    if (!bursts.v || !bank || !amp) {
      free(bank);
      free(amp);
      goto fail;
    }
    for (k = 0; k < nb; k++) {
      JVal *b = (bands && bands->type == J_ARRAY) ? bands->items[k] : NULL;
      bank[k] = band_noise(bl, b ? fn(b, "center", 0) : centers[k],
                           b ? fn(b, "qualityFactor", .7) : qs[k], sr, "white");
      if (!bank[k].v) {
        for (j = 0; j < k; j++)
          audio_free(&bank[j]);
        free(bank);
        free(amp);
        goto fail;
      }
      amp[k] = b ? fn(b, "amplitude", 0) : amps[k];
      {
        double rms = 0;
        for (j = 0; j < bl; j++)
          rms += bank[k].v[j] * bank[k].v[j];
        rms = sqrt(rms / (bl ? bl : 1));
        if (rms > 0)
          for (j = 0; j < bl; j++)
            bank[k].v[j] /= rms;
      }
    }
    {
      double density = fmax(1, fn(bc, "density", 155)), tm = rand01() * .012;
      while (tm < (double)n / sr) {
        size_t start = round_size(tm * sr);
        double intensity = .35 + rand01() * .9;
        if (!add_noise_clap(&bursts, bank, amp, nb, start, sr, intensity)) {
          for (k = 0; k < nb; k++)
            audio_free(&bank[k]);
          free(bank);
          free(amp);
          goto fail;
        }
        if (rand01() < .24) {
          size_t extra = start + round_size(sr * (.006 + rand01() * .018));
          double echo = intensity * (.18 + rand01() * .3);
          if (!add_noise_clap(&bursts, bank, amp, nb, extra, sr, echo)) {
            for (k = 0; k < nb; k++)
              audio_free(&bank[k]);
            free(bank);
            free(amp);
            goto fail;
          }
        }
        tm += -log(fmax(1e-6, rand01())) / density;
      }
    }
    for (k = 0; k < nb; k++)
      audio_free(&bank[k]);
    free(bank);
    free(amp);
    normalize(&bursts, fn(bc, "peak", .95));
  }
  for (i = 0; i < n; i++) {
    double t = (double)i / sr, sample = 0;
    for (j = 0; j < nt; j++) {
      JVal *c = tones[j].cfg;
      double delay = fmax(0, fn(c, "delay", 0)), elapsed = t - delay, f, amp,
             decay, val;
      if (elapsed < 0)
        continue;
      if (isfinite(tones[j].peak)) {
        double rise = fmax(.001, fn(c, "riseTime", .1)),
               fall = fmax(.001, fn(c, "fallTime", .03));
        if (elapsed < rise) {
          double x = elapsed / rise, e = x * x * (3 - 2 * x);
          f = tones[j].start + (tones[j].peak - tones[j].start) * e;
        } else {
          double x = fmin(1, (elapsed - rise) / fall);
          f = tones[j].peak + (tones[j].end - tones[j].peak) * x * x;
        }
      } else {
        double pd = fn(c, "pitchDecay", .02);
        if (pd == 0)
          pd = .02;
        f = tones[j].end + (tones[j].start - tones[j].end) * exp(-elapsed / pd);
      }
      tones[j].phase = fmod(tones[j].phase + f / sr, 1);
      val = sin(TAU * tones[j].phase);
      if (truth(field(c, "frequencyModulation"))) {
        JVal *fm = field(c, "frequencyModulation");
        tones[j].modPhase =
            fmod(tones[j].modPhase + f * fn(fm, "ratio", 0) / sr, 1);
        val = sin(TAU * tones[j].phase +
                  sin(TAU * tones[j].modPhase) * fn(fm, "index", 0));
      }
      amp = fn(c, "amplitude", 1);
      if (amp == 0)
        amp = 1;
      decay = fn(c, "decay", .3);
      if (decay == 0)
        decay = .3;
      sample += val * amp * exp(-elapsed / decay);
    }
    if (bursts.v)
      sample += bursts.v[i];
    for (j = 0; j < nm; j++) {
      double f =
          mem[j].f1 +
          (mem[j].f0 - mem[j].f1) *
              exp(-t / (mem[j].pitchDecay == 0 ? .05 : mem[j].pitchDecay));
      mem[j].phase = fmod(mem[j].phase + f / sr, 1);
      sample += sin(TAU * mem[j].phase) * mem[j].amp * exp(-t / mem[j].decay);
    }
    for (j = 0; j < nmm; j++) {
      mm[j].phase = fmod(mm[j].phase + mm[j].frequency / sr, 1);
      sample += sin(TAU * mm[j].phase) * mm[j].amp * exp(-t / mm[j].decay);
    }
    for (j = 0; j < ni; j++)
      sample += impact_at(&imp[j], t, sr);
    if (has_noise)
      sample += noise_layer_at(&noise, t, sr);
    for (j = 0; j < nl; j++)
      sample += noise_layer_at(&layers[j], t, sr);
    {
      JVal *c = field(p, "click");
      double cd = fn(c, "duration", 0);
      if (truth(c) && cd > 0 && t < cd)
        sample += (rand01() * 2 - 1) * fn(c, "amplitude", 0) * (1 - t / cd);
    }
    {
      JVal *b = field(p, "bursts");
      if (b && b->type == J_ARRAY)
        for (j = 0; j < b->count; j++) {
          double start = num(b->items[j], 0);
          if (start <= t && t < start + .012)
            sample = sample * .2 +
                     (rand01() * 2 - 1) * (1 - (t - start) / .012) * .95;
        }
    }
    if (attack > 0 && t < attack)
      sample *= 1 - exp(-t / fmax(attack / 3, .001));
    r.pcm.v[i] = sample;
  }
  {
    double hp = fn(p, "highpass", 0), lp = fn(p, "lowpass", 0);
    if (hp > 0)
      highpass(&r.pcm, hp * frequency_scale, sr);
    if (lp > 0)
      lowpass(&r.pcm, lp * frequency_scale, sr);
  }
  if (field(p, "graphicEqualizer") &&
      field(p, "graphicEqualizer")->type != J_NULL &&
      !eq(&r.pcm, field(p, "graphicEqualizer"), sr))
    goto fail;
  fade_in(&r.pcm, (size_t)fmin(64, floor(n * .01)));
  {
    double fo = num(field(p, "fadeOut"), 0);
    size_t fl = fo > 0 ? round_size(sr * fo) : (size_t)fmin(96, floor(n * .05));
    if (fl > n)
      fl = n;
    fade_out(&r.pcm, fl);
  }
  if (last_error[0])
    goto fail;
  normalize(&r.pcm, .9);
  if (onsetDelaySamples > 0) {
    Audio delayed = audio_new(renderedLength);
    if (!delayed.v)
      goto fail;
    memcpy(delayed.v + onsetDelaySamples, r.pcm.v, n * sizeof(double));
    audio_free(&r.pcm);
    r.pcm = delayed;
  }
  r.loop = 0;
  r.loopStart = 0;
  r.loopEnd = 0;
  r.natural = 0;
  if (imp)
    for (i = 0; i < ni; i++)
      audio_free(&imp[i].noise);
  if (layers)
    for (i = 0; i < nl; i++)
      audio_free(&layers[i].noise);
  audio_free(&noise.noise);
  audio_free(&bursts);
  free(tones);
  free(mem);
  free(mm);
  free(imp);
  free(layers);
  return r;
fail:
  if (imp)
    for (i = 0; i < ni; i++)
      audio_free(&imp[i].noise);
  if (layers)
    for (i = 0; i < nl; i++)
      audio_free(&layers[i].noise);
  audio_free(&noise.noise);
  audio_free(&bursts);
  audio_free(&r.pcm);
  free(tones);
  free(mem);
  free(mm);
  free(imp);
  free(layers);
  return r;
}

static int waveform(const char *kind, size_t count, double **out) {
  static const double organ[] = {1,  .08, .72, .02, .52, .06, .38, .02,
                                 .3, .04, .22, .02, .16, .02, .12, .08};
  static const double bell[] = {1,   .08,  .72, .06, .46, .035, .28, .025,
                                .19, .015, .12, .01, .08, .008, .05, .005};
  size_t i;
  *out = (double *)xcalloc(count, sizeof(double));
  if (!*out)
    return 0;
  for (i = 0; i < count; i++) {
    double order = i + 1;
    if (!strcmp(kind, "sine"))
      (*out)[i] = i == 0 ? 1 : 0;
    else if (!strcmp(kind, "triangle")) {
      if (((int)order) % 2)
        (*out)[i] = ((i / 2) % 2 == 0 ? 1 : -1) / (order * order);
    } else if (!strcmp(kind, "square"))
      (*out)[i] = ((int)order) % 2 ? 1 / order : 0;
    else if (!strcmp(kind, "saw"))
      (*out)[i] = 1 / order;
    else if (!strcmp(kind, "pulse"))
      (*out)[i] = sin(M_PI * order / 4) / (order * sin(M_PI / 4));
    else if (!strcmp(kind, "organ"))
      (*out)[i] = i < 16 ? organ[i] : .04 / order;
    else if (!strcmp(kind, "flute"))
      (*out)[i] = 1 / pow(order, 2.4);
    else if (!strcmp(kind, "clarinet"))
      (*out)[i] = ((int)order) % 2 ? 1 / order : .025 / order;
    else if (!strcmp(kind, "reed"))
      (*out)[i] = 1 / pow(order, .8);
    else if (!strcmp(kind, "string"))
      (*out)[i] = 1 / pow(order, 1.15);
    else if (!strcmp(kind, "bell"))
      (*out)[i] = i < 16 ? bell[i] : 0;
    else if (!strcmp(kind, "pluck"))
      (*out)[i] = 1 / pow(order, 1.35);
    else if (!strcmp(kind, "hammer"))
      (*out)[i] = exp(-order / (count * .45)) / sqrt(order);
    else if (!strcmp(kind, "bow"))
      (*out)[i] = (((int)order) % 2 ? 1 : .72) / pow(order, 1.05);
    else if (!strcmp(kind, "breath"))
      (*out)[i] = i == 0 ? 1 : .16 / pow(order, 1.5);
    else {
      free(*out);
      *out = NULL;
      return 0;
    }
  }
  return 1;
}

static double *get_harmonics(const JVal *p, size_t *n) {
  double *h = NULL;
  size_t i;
  JVal *v = field(p, "harmonics");
  if (v && v->type == J_ARRAY) {
    *n = v->count;
    h = (double *)xcalloc(*n, sizeof(double));
    if (!h)
      return NULL;
    for (i = 0; i < *n; i++)
      h[i] = num(v->items[i], 0);
  } else {
    *n = 1;
    h = (double *)xcalloc(1, sizeof(double));
    if (h)
      h[0] = 1;
  }
  return h;
}

static Rendered render_melodic(const JVal *p, int sr, double target,
                               double duration) {
  Rendered r;
  int loop = truth(field(p, "loop"));
  size_t n = 0, cycle = 50, start = 0, end = 0, i, j, k, voices = 1, nh = 0;
  double base, natural, weight, layerGain, noiseAmt,
      lowNoiseAmt = 0, inharmonicity, *harm = NULL, *detunes = NULL,
      *phases = NULL, *modPhases = NULL;
  Audio out = {0, 0}, noise = {0, 0}, lowNoise = {0, 0};
  double *voicePh = NULL, *ampPh = NULL;
  JVal *env = field(p, "envelope"), *fm = field(p, "frequencyModulation"),
       *dv = field(p, "detune"), *partialDecay = field(p, "partialDecay"),
       *pitchScoop = field(p, "pitchScoop"), *vibrato = field(p, "vibrato"),
       *tremolo = field(p, "tremolo");
  size_t partialDecayCount =
      partialDecay && partialDecay->type == J_ARRAY ? partialDecay->count : 0;
  int usefm = truth(fm);
  int antiAlias = ft(p, "antiAlias");
  int hasPitchScoop = 0, hasVibrato = 0, hasTremolo = 0;
  double scoopTime = 0, scoopDepth = 0, vibratoDepth = 0, vibratoRate = 0,
         vibratoOnset = .12, tremoloRate = 12, tremoloDepth = .75,
         fmRatio = 0, fmIndex = 0;
  double release, attack, decay, sustain;
  memset(&r, 0, sizeof(r));
  r.rate = sr;
  if (sr <= 0) {
    set_error("Sample rate must be positive.");
    return r;
  }
  if (!env) {
    attack = .005;
    decay = .5;
    sustain = 0;
    release = .3;
  } else {
    if (env->type != J_OBJECT) {
      set_error("Melodic envelope must be an object.");
      return r;
    }
    attack = fn(env, "attack", .005);
    decay = fn(env, "decay", .5);
    sustain = fn(env, "sustain", 0);
    release = fn(env, "release", .3);
  }
  if (loop) {
    double t = target > 0 ? target : fn(p, "frequency", 441);
    if (field(p, "cycleSamples") &&
        field(p, "cycleSamples")->type == J_NUMBER &&
        num(field(p, "cycleSamples"), 0) != 0) {
      cycle = round_size(num(field(p, "cycleSamples"), 0));
      if (last_error[0])
        return r;
    } else {
      cycle = round_size(sr / t);
      if (last_error[0])
        return r;
      if (cycle < 2)
        cycle = 2;
    }
    natural = (double)sr / cycle;
    {
      int explicitTiming =
          has(p, "loopStartSeconds") || has(p, "loopEndSeconds");
      size_t sc, cycles;
      if (explicitTiming &&
          (!field(p, "loopStartSeconds") || !field(p, "loopEndSeconds") ||
           num(field(p, "loopStartSeconds"), -1) < 0 ||
           num(field(p, "loopEndSeconds"), 0) <=
               num(field(p, "loopStartSeconds"), 0))) {
        set_error("Loop start and end times must be valid, increasing seconds "
                  "values.");
        return r;
      }
      if (explicitTiming)
        sc = round_size(fn(p, "loopStartSeconds", 0) * natural);
      else {
        double loopSkip = fn(p, "loopSkip", 0);
        sc = round_size(loopSkip ? loopSkip : 3);
      }
      if (last_error[0])
        return r;
      if (explicitTiming)
        cycles = round_size(fn(p, "loopEndSeconds", 0) * natural);
      else {
        double configuredCycles = fn(p, "cycles", 0);
        cycles = round_size(configuredCycles ? configuredCycles : 12);
      }
      if (last_error[0])
        return r;
      if (explicitTiming) {
        if (sc == SIZE_MAX) {
          set_error("Calculated sample position is invalid.");
          return r;
        }
        if (cycles < sc + 1)
          cycles = sc + 1;
      }
      layerGain = low_layer_gain(p);
      if (last_error[0])
        return r;
      if (layerGain > 0 && layer_weight(natural) > 0) {
        sc -= sc % 2;
        if (cycles > SIZE_MAX - (cycles % 2)) {
          set_error("Calculated sample position is invalid.");
          return r;
        }
        cycles += cycles % 2;
        if (sc > SIZE_MAX - 2) {
          set_error("Calculated sample position is invalid.");
          return r;
        }
        if (cycles < sc + 2)
          cycles = sc + 2;
      }
      {
        size_t tail;
        if (field(p, "tailCycles") &&
            field(p, "tailCycles")->type == J_NUMBER &&
            num(field(p, "tailCycles"), 0) != 0) {
          tail = round_size(num(field(p, "tailCycles"), 0));
          if (last_error[0])
            return r;
        } else {
          tail = round_size(ceil(t * (release > 0 ? release : .3)));
          if (last_error[0])
            return r;
          if (tail < 4)
            tail = 4;
        }
        if (cycles > SIZE_MAX / cycle || sc > SIZE_MAX / cycle ||
            tail > SIZE_MAX / cycle) {
          set_error("Rendered sample length is invalid or too large.");
          return r;
        }
        start = sc * cycle;
        end = cycles * cycle;
        if (end > SIZE_MAX - tail * cycle) {
          set_error("Rendered sample length is invalid or too large.");
          return r;
        }
        n = end + tail * cycle;
      }
    }
  } else {
    natural = target > 0 ? target : fn(p, "frequency", 441);
    if (natural == 0)
      natural = 441;
    base = natural;
    if (field(p, "length") && num(field(p, "length"), 0) != 0)
      n = round_size(num(field(p, "length"), 0) * sr / 22050.0);
    else {
      if (duration == 0)
        duration = .25;
      n = round_size(sr * duration);
    }
  }
  if (loop) {
    base = natural;
  } else if (!(field(p, "length") && num(field(p, "length"), 0) != 0) &&
             duration == 0)
    duration = .25;
  if (!check_length(n))
    return r;
  if (loop && natural <= 0) {
    set_error("Loop frequency must be positive.");
    return r;
  }
  weight = layer_weight(natural);
  decay = low_register_decay(p, decay, weight);
  if (last_error[0])
    return r;
  layerGain = low_layer_gain(p) * weight;
  if (last_error[0])
    return r;
  inharmonicity = loop ? 0 : fn(p, "inharmonicity", 0);
  harm = get_harmonics(p, &nh);
  if (!harm)
    return r;
  if (weight > 0 && !apply_low_harmonics(p, &harm, &nh, weight)) {
    free(harm);
    return r;
  }
  if (!loop && dv && dv->type == J_ARRAY) {
    voices = dv->count;
    detunes = (double *)xcalloc(voices, sizeof(double));
    if (!detunes)
      goto fail;
    for (i = 0; i < voices; i++)
      detunes[i] = pow(2, num(dv->items[i], 0) / 1200);
  } else {
    detunes = (double *)xcalloc(1, sizeof(double));
    if (!detunes)
      goto fail;
    detunes[0] = 1;
  }
  if (!voices) {
    set_error("Detune must define at least one voice.");
    goto fail;
  }
  if (loop && usefm) {
    double ratio = num(field(fm, "ratio"), NAN);
    if (!isfinite(ratio) || floor(ratio) != ratio)
      usefm = 0;
  }
  if (nh == 0)
    usefm = 0;
  if (usefm) {
    fmRatio = fn(fm, "ratio", 0);
    fmIndex = fn(fm, "index", 0);
  }
  phases = (double *)xcalloc(nh, sizeof(double));
  if (!phases)
    goto fail;
  if (field(p, "phases") && field(p, "phases")->type == J_ARRAY) {
    JVal *v = field(p, "phases");
    for (i = 0; i < nh && i < v->count; i++)
      phases[i] = fmod(num(v->items[i], 0), 1);
  }
  voicePh = (double *)xcalloc(voices * nh, sizeof(double));
  ampPh = (double *)xcalloc(voices * nh, sizeof(double));
  modPhases = (double *)xcalloc(voices, sizeof(double));
  if (!voicePh || !ampPh || !modPhases)
    goto fail;
  for (i = 0; i < voices; i++)
    for (j = 0; j < nh; j++)
      voicePh[i * nh + j] = phases[j];
  out = audio_new(n);
  if (!out.v)
    goto fail;
  noiseAmt = fn(p, "noise", 0);
  if (loop && noiseAmt != 0 && !ft(p, "noiseOnly")) {
    size_t nn = ft(p, "loopNoise") ? ((end > start) ? end - start : 2) : cycle;
    if (nn < 2)
      nn = 2;
    noise = noise_make(nn, "pink");
    if (!noise.v)
      goto fail;
    normalize(&noise, 1);
  }
  if (loop && ft(p, "noiseOnly"))
    lowNoiseAmt = fn(p, "lowNoise", 0);
  if (lowNoiseAmt > 0) {
    lowNoise = noise_make(cycle, "brown");
    if (!lowNoise.v)
      goto fail;
    normalize(&lowNoise, 1);
  }
  hasPitchScoop = !loop && truth(pitchScoop);
  if (hasPitchScoop) {
    scoopTime = fn(pitchScoop, "time", .03);
    scoopDepth = fn(pitchScoop, "depth", .05);
  }
  hasVibrato = !loop && truth(vibrato);
  if (hasVibrato) {
    vibratoDepth = fn(vibrato, "depth", 0);
    vibratoRate = fn(vibrato, "rate", 0);
    vibratoOnset = fn(p, "vibratoOnset", .12);
  }
  hasTremolo = loop && truth(tremolo);
  if (hasTremolo) {
    tremoloRate = fn(tremolo, "rate", 12);
    tremoloDepth = fn(tremolo, "depth", .75);
    if (tremoloRate == 0)
      tremoloRate = 12;
    if (tremoloDepth == 0)
      tremoloDepth = .75;
    tremoloRate = clampd(tremoloRate, .1, 25);
    tremoloDepth = clampd(tremoloDepth, 0, 1);
  }
  {
    size_t fade = (loop && (!field(p, "loopFadeIn") ||
                            boolean(field(p, "loopFadeIn"), 1)))
                      ? cycle
                      : 0;
    double lav = fn(p, "loopAttack", 0);
    size_t la = (loop && fade && lav > 0)
                    ? (size_t)fmin(start, fmax(1, round_size(sr * lav)))
                    : 0;
    double pluck = num(field(p, "pluckPosition"), NAN);
    int hasPluck = field(p, "pluckPosition") && isfinite(pluck);
    if (hasPluck)
      pluck = clampd(pluck, .01, .49);
    for (i = 0; i < n; i++) {
      double t = (double)i / sr, sample = 0, scoop = 0, vib = 0;
      if (hasPitchScoop && t < scoopTime * 4)
        scoop = scoopDepth * exp(-t / scoopTime);
      if (hasVibrato)
        vib = vibratoDepth *
              fmin(1, t / fmax(.001, vibratoOnset)) *
              sin(TAU * vibratoRate * t);
      for (j = 0; j < voices; j++) {
        double f = base * detunes[j] * (1 + vib) * (1 + scoop);
        if (usefm) {
          modPhases[j] = fmod(modPhases[j] + f * fmRatio / sr, 1);
          voicePh[j * nh] = fmod(voicePh[j * nh] + f / sr, 1);
          sample +=
              sin(TAU * voicePh[j * nh] + sin(TAU * modPhases[j]) * fmIndex);
        } else
          for (k = 0; k < nh; k++) {
            double h = harm[k], order = k + 1,
                   stretch =
                       inharmonicity > 0
                           ? order * sqrt(1 + inharmonicity * order * order)
                           : order,
                   pf, amp;
            if (h == 0)
              continue;
            pf = f * stretch;
            voicePh[j * nh + k] = fmod(voicePh[j * nh + k] + pf / sr, 1);
            if (antiAlias && pf >= sr * .49)
              continue;
            amp = h;
            if (hasPluck)
              amp *= fabs(sin(M_PI * order * pluck)) /
                     fmax(.01, fabs(sin(M_PI * pluck)));
            if (k < partialDecayCount) {
              double d = num(partialDecay->items[k], 1);
              if (d == 0)
                d = 1;
              amp *= exp(-t / d);
            }
            sample += amp * sin(TAU * voicePh[j * nh + k]);
            if (layerGain > 0) {
              double lf = f * .5 * (k + 1);
              ampPh[j * nh + k] = fmod(ampPh[j * nh + k] + lf / sr, 1);
              if (!antiAlias || lf < sr * .49)
                sample += layerGain * h * sin(TAU * ampPh[j * nh + k]);
            }
          }
      }
      sample /= voices;
      if (noiseAmt != 0) {
        double z = noise.n ? noise.v[i % noise.n] : rand01() * 2 - 1;
        sample = sample * (1 - noiseAmt) + z * noiseAmt;
      }
      if (lowNoise.n) {
        double z = lowNoise.v[i % cycle];
        sample = sample * (1 - lowNoiseAmt) + z * lowNoiseAmt;
      }
      if (hasTremolo)
        sample *= 1 - tremoloDepth +
                  tremoloDepth * (.5 + .5 * sin(TAU * tremoloRate * t));
      {
        double e = 1;
        if (loop) {
          if (la && i < la)
            e = .5 * (1 - cos(M_PI * i / la));
          else if (!la && i < fade)
            e = (double)i / fade;
        } else {
          if (t < attack)
            e = 1 - exp(-t / fmax(attack / 3, .001));
          else if (t < attack + decay)
            e = sustain +
                (1 - sustain) * exp(-(t - attack) / fmax(decay / 3, .001));
          else
            e = sustain;
          if (release > 0) {
            double rt = (double)n / sr - release;
            if (t > rt)
              e *= exp(-3 * ((t - rt) / release));
          }
        }
        out.v[i] = sample * e;
      }
    }
  }
  {
    JVal *c = loop ? field(p, "loopAttackNoise") : field(p, "attackNoise");
    if (truth(c)) {
      double d = fn(c, "duration", .015);
      size_t count =
          (size_t)fmin(n, fmin(round_size(sr * d), loop ? start : n));
      Audio b = noise_make(count, "pink");
      if (!b.v)
        goto fail;
      for (i = 0; i < count; i++)
        out.v[i] +=
            b.v[i] * fn(c, "amplitude", .1) * exp(-(double)i / (sr * d * .3));
      audio_free(&b);
    }
  }
  if (!loop && truth(field(p, "pluckTransient"))) {
    JVal *c = field(p, "pluckTransient");
    size_t count =
        (size_t)fmin(n, fmax(1, round_size(sr * fn(c, "duration", .012))));
    double d = count / (double)sr, dec = fn(c, "decay", d * .45);
    Audio b =
        band_noise(count, fn(c, "frequency", 2500), fn(c, "qualityFactor", 1),
                   sr, str(field(c, "type"), "pink"));
    if (!b.v)
      goto fail;
    for (i = 0; i < count; i++)
      out.v[i] += b.v[i] * fn(c, "amplitude", .03) *
                  exp(-((double)i / sr) / (dec == 0 ? d * .45 : dec));
    audio_free(&b);
  }
  if (!loop && truth(field(p, "attackBoost"))) {
    JVal *c = field(p, "attackBoost");
    double d = clampd(fn(c, "duration", .05), .001, .5),
           gain = fmax(1, fn(c, "gain", 1));
    size_t count = (size_t)fmin(n, round_size(sr * d));
    for (i = 0; i < count; i++)
      out.v[i] *= 1 + (gain - 1) * exp(-((double)i / sr) / fmax(d / 3, .001));
  }
  if (loop && n > end) {
    size_t tail = n - end;
    for (i = 0; i < tail; i++)
      out.v[end + i] *= .5 * (1 + cos(M_PI * (i + 1) / tail));
  }
  {
    JVal *b = field(p, "brightness");
    if (truth(b)) {
      if (loop && fn(b, "loopCutoff", 0) > 0)
        lowpass(&out, fn(b, "loopCutoff", 0), sr);
      else if (!loop)
        brightness(&out, fn(b, "start", 8000), fn(b, "end", 1200), sr);
    }
  }
  if (truth(field(p, "guitarAmplifier")))
    guitar_amp(&out, field(p, "guitarAmplifier"), sr);
  if (last_error[0])
    goto fail;
  if (truth(field(p, "formants")) && !formants(&out, field(p, "formants"), sr))
    goto fail;
  if (truth(field(p, "drive")))
    softclip(&out, fn(p, "drive", 0));
  if (field(p, "graphicEqualizer") &&
      field(p, "graphicEqualizer")->type != J_NULL &&
      !eq(&out, field(p, "graphicEqualizer"), sr))
    goto fail;
  if (!loop) {
    size_t count = (size_t)fmin(n, round_size(sr * .002));
    for (i = 0; i < count; i++)
      out.v[i] *= (double)i / count;
  }
  if (fn(p, "highpass", 0) > 0)
    highpass(&out, fn(p, "highpass", 0), sr);
  if (last_error[0])
    goto fail;
  normalize(&out, .9);
  r.pcm = out;
  r.loop = loop;
  r.loopStart = start;
  r.loopEnd = end;
  r.natural = natural;
  r.rate = sr;
  free(harm);
  free(detunes);
  free(phases);
  free(voicePh);
  free(ampPh);
  free(modPhases);
  audio_free(&noise);
  audio_free(&lowNoise);
  return r;
fail:
  free(harm);
  free(detunes);
  free(phases);
  free(voicePh);
  free(ampPh);
  free(modPhases);
  audio_free(&noise);
  audio_free(&lowNoise);
  audio_free(&out);
  return r;
}

static int bytes_audio(Bytes *b, const Audio *a) {
  size_t i;
  for (i = 0; i < a->n; i++) {
    double x = clampd(a->v[i], -1, 1);
    long v = (long)clampd(floor(x * 32768 + .5), -32768, 32767);
    uint16_t u = (uint16_t)(int16_t)v;
    if (!b16(b, u))
      return 0;
  }
  return 1;
}
static int encode_patch(Bytes *b, const char *shortName, const char *sampleName,
                        const Audio *a, int loop, int sustain, size_t loopStart,
                        size_t loopEnd, double rate, double root, double low,
                        double high, int scale, int hzHeader,
                        const unsigned char *er, const unsigned char *eo,
                        const unsigned char *trem) {
  uint64_t layer = 47 + (uint64_t)96 + (uint64_t)a->n * 2;
  uint32_t inst = (uint32_t)(63 + layer), data = inst;
  size_t i;
  unsigned char zeros[40] = {0}, defaultRates[6] = {0},
                defaultOff[6] = {255, 255, 255, 0, 0, 0};
  double rateField = hzHeader ? rate : round_js(1e9 / rate);
  if (!a->n) {
    set_error("Patch PCM data must not be empty.");
    return 0;
  }
  if (a->n > (UINT32_MAX - 96u) / 2u || layer > UINT32_MAX - 63u) {
    set_error("GUS patch exceeds the format size limit.");
    return 0;
  }
  if (!valid_positive(root) || !valid_positive(low) || !valid_positive(high) ||
      !valid_positive(rate)) {
    set_error("Patch frequencies and sample rate must be positive.");
    return 0;
  }
  if (scale < 0 || scale > 127) {
    set_error("Scale frequency must be an integer MIDI pitch from 0 to 127.");
    return 0;
  }
  if (loop && (loopEnd <= loopStart || loopEnd > a->n)) {
    set_error(
        "Loop points must be increasing sample indices within the PCM data.");
    return 0;
  }
  if (rateField < 0 || rateField > 65535) {
    set_error("Sample rate does not fit the 16-bit GUS header field; use "
              "sampleRateHzInHeader for low-rate PCM.");
    return 0;
  }
  if (!fixed(b, "GF1PATCH110", 12) || !fixed(b, "ID#000002", 10) ||
      !fixed(b, "Generated by C++ ProjectPatchGenerator", 60) || !b8(b, 1) ||
      !b8(b, 1) || !b8(b, 1) || !b16(b, 1) || !b16(b, 100) || !b32(b, data) ||
      !append_bytes(b, zeros, 36) || !b16(b, 0) || !fixed(b, shortName, 16) ||
      !b32(b, inst) || !b8(b, 1) || !append_bytes(b, zeros, 40) || !b8(b, 0) ||
      !b8(b, 0) || !b32(b, layer) || !b8(b, 1) || !append_bytes(b, zeros, 40))
    return 0;
  {
    char sn[8];
    memset(sn, 0, sizeof(sn));
    for (i = 0; i < 7 && sampleName[i]; i++) {
      unsigned char c = (unsigned char)sampleName[i];
      sn[i] = ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
               (c >= '0' && c <= '9'))
                  ? (char)c
                  : '_';
    }
    if (!*sn)
      memcpy(sn, "PATCH", 5);
    if (!fixed(b, sn, 7) || !b8(b, 0) || !b32(b, a->n * 2) ||
        !b32(b, loop ? loopStart * 2 : 0) || !b32(b, loop ? loopEnd * 2 : 0) ||
        !b16(b, (uint32_t)round_js(rateField)) ||
        !b32(b, (uint32_t)round_js(low)) ||
        !b32(b, (uint32_t)round_js(high)) ||
        !b32(b, (uint32_t)round_js(root)) || !b16(b, 0) || !b8(b, 7))
      return 0;
  }
  if (!append_bytes(b, loop ? er : defaultRates, 6) ||
      !append_bytes(b, loop ? eo : defaultOff, 6) ||
      !append_bytes(b, trem, 3) || !b8(b, 0) || !b8(b, 0) || !b8(b, 0) ||
      !b8(b,
          (uint32_t)(1 | (loop ? (0x04 | 0x40 | (sustain ? 0x20 : 0)) : 0))) ||
      !b16(b, (uint32_t)scale) || !b16(b, 1024) ||
      !append_bytes(b, zeros, 36) || !bytes_audio(b, a))
    return 0;
  return b->n == (size_t)129 + data;
}

static JVal *jnumber(double x) {
  JVal *v = jnew(J_NUMBER);
  if (v)
    v->number = x;
  return v;
}
static int object_set(JVal *o, const char *k, JVal *v) {
  JPair *p, *prev = NULL;
  if (!o || o->type != J_OBJECT || !v)
    return 0;
  for (p = o->pairs; p; p = p->next) {
    if (!strcmp(p->key, k)) {
      jfree(p->value);
      p->value = v;
      return 1;
    }
    prev = p;
  }
  p = (JPair *)xcalloc(1, sizeof(*p));
  if (!p)
    return 0;
  p->key = copy_n(k, strlen(k));
  if (!p->key) {
    free(p);
    return 0;
  }
  p->value = v;
  if (prev)
    prev->next = p;
  else
    o->pairs = p;
  o->count++;
  return 1;
}
static void object_remove(JVal *o, const char *k) {
  JPair *p, *prev = NULL;
  if (!o || o->type != J_OBJECT)
    return;
  for (p = o->pairs; p; p = p->next) {
    if (!strcmp(p->key, k)) {
      if (prev)
        prev->next = p->next;
      else
        o->pairs = p->next;
      free(p->key);
      jfree(p->value);
      free(p);
      o->count--;
      return;
    }
    prev = p;
  }
}
static int number_is_int(const JVal *v) {
  return v && v->type == J_NUMBER && isfinite(v->number) &&
         floor(v->number) == v->number;
}
static char *suffix_name(const char *name, const char *wave) {
  size_t a = strlen(name), b = strlen(wave);
  char *s = (char *)malloc(a + b + 4);
  if (!s) {
    set_error("Out of memory.");
    return NULL;
  }
  memcpy(s, name, a);
  memcpy(s + a, " (", 2);
  memcpy(s + a + 2, wave, b);
  memcpy(s + a + b + 2, ")", 2);
  s[a + b + 4 - 1] = 0;
  return s;
}
static int set_custom_harmonics(JVal *p, const JVal *wave,
                                const char **applied) {
  JVal *a = NULL;
  size_t i, n;
  double *h = NULL;
  if (wave->type == J_ARRAY) {
    n = wave->count;
    h = (double *)xcalloc(n, sizeof(double));
    if (!h)
      return 0;
    for (i = 0; i < n; i++) {
      if (!wave->items[i] || wave->items[i]->type != J_NUMBER ||
          !isfinite(wave->items[i]->number)) {
        free(h);
        set_error("Custom waveform must contain finite numbers.");
        return 0;
      }
      h[i] = wave->items[i]->number;
    }
    *applied = "custom";
  } else if (wave->type == J_STRING) {
    JVal *old = field(p, "harmonics");
    n = old && old->type == J_ARRAY ? old->count : 1;
    if (n == 0 || !waveform(wave->string, n, &h)) {
      size_t used;
      set_errorf("Unknown waveform: ", wave->string);
      used = strlen(last_error);
      if (used < sizeof(last_error) - 1) {
        const char *suffix =
            ". Use a supported waveform name or harmonic array.";
        size_t room = sizeof(last_error) - used - 1, take = strlen(suffix);
        if (take > room)
          take = room;
        memcpy(last_error + used, suffix, take);
        last_error[used + take] = 0;
      }
      return 0;
    }
    *applied = wave->string;
  } else {
    set_error("Waveform must be a supported name or harmonic array.");
    return 0;
  }
  a = jnew(J_ARRAY);
  if (!a) {
    free(h);
    return 0;
  }
  for (i = 0; i < n; i++) {
    JVal *v = jnumber(h[i]);
    if (!v || a->count == a->capacity) {
      size_t nc = a->capacity ? a->capacity * 2 : 8;
      JVal **q;
      if (!v) {
        jfree(a);
        free(h);
        return 0;
      }
      q = (JVal **)realloc(a->items, nc * sizeof(*q));
      if (!q) {
        jfree(v);
        jfree(a);
        free(h);
        set_error("Out of memory.");
        return 0;
      }
      a->items = q;
      a->capacity = nc;
    }
    a->items[a->count++] = v;
  }
  free(h);
  if (!object_set(p, "harmonics", a))
    return 0;
  object_remove(p, "renderMode");
  return 1;
}
static size_t utf8_character_bytes(const unsigned char *text) {
  size_t width, i;
  if (text[0] < 0x80)
    return 1;
  if (text[0] >= 0xc2 && text[0] <= 0xdf)
    width = 2;
  else if (text[0] >= 0xe0 && text[0] <= 0xef)
    width = 3;
  else if (text[0] >= 0xf0 && text[0] <= 0xf4)
    width = 4;
  else
    return 1;
  for (i = 1; i < width; ++i) {
    if (!text[i] || (text[i] & 0xc0) != 0x80)
      return 1;
  }
  return width;
}

static int get_patch_bytes(const JVal *request, Bytes *out) {
  JVal *preset = (JVal *)field(request, "preset"),
       *wv = field(request, "waveform"),
       *rootVal = field(request, "rootFrequency");
  const char *name = str(field(request, "name"), NULL),
             *shortName = str(field(request, "shortName"), NULL),
             *description = str(field(request, "description"), NULL),
             *applied = NULL;
  char *patchName = NULL;
  char descriptionBuffer[241];
  int isDrum = boolean(field(request, "isDrum"), 0), program, pitchFrom,
      pitchTo, rate, renderRate, fullRange;
  double master, gain, root, natural, renderDuration, tuning = 0, low, high;
  Rendered r;
  Audio pcm = {0, 0};
  unsigned char rates[6] = {9, 0, 0, 69, 0, 0},
                offsets[6] = {255, 255, 255, 0, 0, 0}, trem[3] = {0, 0, 0};
  int scale, hzHeader, sustain;
  size_t i, descriptionLength, descriptionOffset = 0, descriptionCharacters = 0;
  memset(&r, 0, sizeof(r));
  memset(out, 0, sizeof(*out));
  if (!preset || preset->type != J_OBJECT) {
    set_error("Preset must be an object.");
    return 0;
  }
  if (!name || !shortName || !description) {
    set_error("Name, shortName, and description must be strings.");
    return 0;
  }
  descriptionLength = strlen(description);
  if (strlen(shortName) > 16 || !descriptionLength) {
    set_error("Patch shortName must be at most 16 bytes and description must "
              "not be empty.");
    return 0;
  }
  while (descriptionOffset < descriptionLength && descriptionCharacters < 60) {
    size_t characterBytes = utf8_character_bytes(
        (const unsigned char *)description + descriptionOffset);
    if (descriptionOffset + characterBytes >= sizeof(descriptionBuffer))
      break;
    memcpy(descriptionBuffer + descriptionOffset, description + descriptionOffset,
           characterBytes);
    descriptionOffset += characterBytes;
    ++descriptionCharacters;
  }
  descriptionBuffer[descriptionOffset] = '\0';
  description = descriptionBuffer;
  if (!field(request, "isDrum") || field(request, "isDrum")->type != J_BOOL) {
    set_error("isDrum must be a boolean.");
    return 0;
  }
  if (!number_is_int(field(request, "program")) ||
      num(field(request, "program"), -1) < 0 ||
      num(field(request, "program"), 128) > 127) {
    set_error("Program must be an integer from 0 to 127.");
    return 0;
  }
  if (!number_is_int(field(request, "pitchFrom")) ||
      !number_is_int(field(request, "pitchTo"))) {
    set_error("Pitch range must be MIDI notes from 0 to 127, with pitchFrom no "
              "greater than pitchTo.");
    return 0;
  }
  program = (int)num(field(request, "program"), 0);
  pitchFrom = (int)num(field(request, "pitchFrom"), 0);
  pitchTo = (int)num(field(request, "pitchTo"), 127);
  if (pitchFrom < 0 || pitchFrom > 127 || pitchTo < 0 || pitchTo > 127 ||
      pitchFrom > pitchTo) {
    set_error("Pitch range must be MIDI notes from 0 to 127, with pitchFrom no "
              "greater than pitchTo.");
    return 0;
  }
  if (!field(request, "sampleRate") ||
      !number_is_int(field(request, "sampleRate")) ||
      num(field(request, "sampleRate"), 0) <= 0 ||
      num(field(request, "sampleRate"), 0) > INT_MAX) {
    set_error("Sample rate must be a positive integer.");
    return 0;
  }
  if (!field(request, "duration") ||
      !isfinite(num(field(request, "duration"), NAN)) ||
      num(field(request, "duration"), 0) <= 0) {
    set_error("Duration has an invalid numeric value.");
    return 0;
  }
  if (!field(request, "masterGain") ||
      !isfinite(num(field(request, "masterGain"), NAN)) ||
      num(field(request, "masterGain"), -1) < 0) {
    set_error("Preset-set gain has an invalid numeric value.");
    return 0;
  }
  if (field(request, "usePresetDuration") &&
      field(request, "usePresetDuration")->type != J_BOOL) {
    set_error("usePresetDuration must be a boolean.");
    return 0;
  }
  if (field(request, "sampleRateHzInHeader") &&
      field(request, "sampleRateHzInHeader")->type != J_BOOL) {
    set_error("sampleRateHzInHeader must be a boolean.");
    return 0;
  }
  if (rootVal && rootVal->type != J_NULL) {
    if (rootVal->type != J_NUMBER || !valid_positive(rootVal->number)) {
      set_error("Root frequency has an invalid numeric value.");
      return 0;
    }
  }
  if (field(request, "seed")) {
    JVal *s = field(request, "seed");
    if (!number_is_int(s) || s->number < 0 || s->number > 4294967295.0) {
      set_error("Seed must be an unsigned 32-bit integer.");
      return 0;
    }
    rng_state = (uint64_t)(uint32_t)s->number;
    if (!rng_state)
      rng_state = UINT64_C(0x9e3779b97f4a7c15);
  } else {
    rng_state = (uint64_t)time(NULL) ^ (uint64_t)(uintptr_t)request ^
                (++rng_counter * UINT64_C(0x9e3779b97f4a7c15));
    if (!rng_state)
      rng_state = UINT64_C(0x4d595df4d0f33173);
  }
  rate = (int)num(field(request, "sampleRate"), 22050);
  renderRate = rate;
  if (!isDrum && wv && wv->type != J_NULL &&
      !(wv->type == J_STRING && !strcmp(wv->string, "preset"))) {
    if (wv->type != J_ARRAY && wv->type != J_STRING) {
      set_error("Waveform must be a supported name or harmonic array.");
      return 0;
    }
    if (!set_custom_harmonics(preset, wv, &applied))
      return 0;
  } else if (!isDrum) {
    JVal *def = field(preset, "defaultWaveform");
    if (def && def->type != J_NULL) {
      if (def->type != J_ARRAY && def->type != J_STRING) {
        set_error("Waveform must be a supported name or harmonic array.");
        return 0;
      }
      if (!set_custom_harmonics(preset, def, &applied))
        return 0;
    }
  }
  patchName = applied ? suffix_name(name, applied) : copy_n(name, strlen(name));
  if (!patchName)
    return 0;
  fullRange = !isDrum && pitchFrom == 0 && pitchTo == 127;
  if (rootVal && rootVal->type == J_NUMBER)
    root = rootVal->number;
  else if (isDrum)
    root = round_js(midi_freq(program));
  else
    root = fullRange ? fn(preset, "frequency", 441)
                     : midi_freq(round_js((pitchFrom + pitchTo) / 2.0));
  if (!valid_positive(root)) {
    set_error("Root frequency must be positive.");
    goto fail;
  }
  if (isDrum) {
    JVal *pr = field(preset, "sampleRate");
    if (pr && pr->type == J_NUMBER) {
      if (pr->number <= 0 || floor(pr->number) != pr->number ||
          pr->number > INT_MAX) {
        snprintf(last_error, sizeof(last_error),
                 "Invalid sample rate for drum instrument: %s.", name);
        goto fail;
      }
      if (pr->number > renderRate)
        renderRate = (int)pr->number;
    }
  } else {
    if (truth(field(preset, "loop")) && root > renderRate / 5.0) {
      double x = ceil(root * 5);
      if (x > 65535) {
        set_error("The sample root frequency exceeds the GUS patch sample-rate "
                  "limit.");
        goto fail;
      }
      renderRate = (int)x;
    }
    {
      double minRate = floor(root / .49) + 1;
      if (minRate > renderRate)
        renderRate = (int)minRate;
      if (renderRate > 65535) {
        set_error("The sample root frequency exceeds the GUS patch sample-rate "
                  "limit.");
        goto fail;
      }
    }
  }
  if (isDrum) {
    r = render_drum(preset, renderRate, 1, 0, 0);
    natural = root;
  } else if (!strcmp(str(field(preset, "renderMode"), ""), "drum")) {
    double reference = fn(preset, "frequency", 0), scale;
    JVal *tones = field(preset, "tones");
    if (reference <= 0 && tones && tones->type == J_ARRAY && tones->count)
      reference = fn(tones->items[0], "endFrequency", 0);
    if (reference <= 0) {
      set_error(
          "One-shot melodic presets require a positive reference frequency.");
      goto fail;
    }
    scale = ft(preset, "pitchInvariant") ? 1 : root / reference;
    renderDuration = boolean(field(request, "usePresetDuration"), 1)
                         ? fn(preset, "duration", .5)
                         : num(field(request, "duration"), .25);
    r = render_drum(preset, renderRate, scale, renderDuration, 1);
    if (r.pcm.v && truth(field(preset, "loop"))) {
      size_t ls = (size_t)fmin(
          r.pcm.n,
          round_size(fmax(0, fn(preset, "loopStartSeconds", 0)) * renderRate));
      if (ls >= r.pcm.n)
        ls = r.pcm.n - 1;
      size_t le = (size_t)fmax(
          ls + 1, fmin(r.pcm.n, round_size(fn(preset, "loopEndSeconds",
                                              fn(preset, "duration", .5)) *
                                           renderRate)));
      size_t cross = (size_t)fmin(
          round_size(fn(preset, "loopCrossfadeSeconds", 0) * renderRate),
          (le - ls) / 4);
      if (cross > 1) {
        size_t outn = r.pcm.n - cross, pos = 0;
        Audio joined = audio_new(outn);
        if (!joined.v)
          goto fail;
        for (i = 0; i < ls; i++)
          joined.v[pos++] = r.pcm.v[i];
        for (i = 0; i < cross; i++) {
          double mix = (double)i / (cross - 1);
          joined.v[pos++] =
              r.pcm.v[le - cross + i] * (1 - mix) + r.pcm.v[ls + i] * mix;
        }
        for (i = ls + cross; i < le - cross; i++)
          joined.v[pos++] = r.pcm.v[i];
        for (i = le; i < r.pcm.n; i++)
          joined.v[pos++] = r.pcm.v[i];
        audio_free(&r.pcm);
        r.pcm = joined;
        le -= cross;
      }
      r.loop = 1;
      r.loopStart = ls;
      r.loopEnd = le;
    }
    natural = root;
  } else {
    r = render_melodic(preset, renderRate, root,
                       num(field(request, "duration"), .25));
    natural = r.natural > 0 ? r.natural : root;
  }
  if (!r.pcm.v || last_error[0])
    goto fail;
  gain = fn(preset, "gain", 1);
  if (!isfinite(gain) || gain < 0) {
    set_error("Instrument gain has an invalid numeric value.");
    goto fail;
  }
  master = num(field(request, "masterGain"), 1);
  if (ft(preset, "mute"))
    gain = 0;
  else
    gain *= master;
  pcm = audio_new(r.pcm.n);
  if (!pcm.v)
    goto fail;
  for (i = 0; i < pcm.n; i++)
    pcm.v[i] = r.pcm.v[i] * gain;
  sustain = !field(preset, "sustainLoop") ||
            field(preset, "sustainLoop")->type != J_BOOL ||
            ft(preset, "sustainLoop");
  if (!isDrum && field(preset, "tuningOffsetCents") &&
      field(preset, "tuningOffsetCents")->type != J_NULL) {
    JVal *t = field(preset, "tuningOffsetCents");
    if (t->type != J_NUMBER || !isfinite(t->number) || fabs(t->number) > 100) {
      set_error(
          "Tuning offset must be a finite value between -100 and 100 cents.");
      goto fail;
    }
    tuning = t->number;
  }
  {
    double rootm = round_js(natural * 1000 / pow(2, tuning / 1200));
    low = isDrum || fullRange ? 8176 : floor(midi_freq(pitchFrom) * 1000);
    high = isDrum || fullRange ? 12543854 : ceil(midi_freq(pitchTo) * 1000);
    scale =
        isDrum
            ? program
            : (fullRange
                   ? (int)clampd(floor(69 + 12 * log2(rootm / 1000 / 440) + .5),
                                 0, 127)
                   : (int)round_js((pitchFrom + pitchTo) / 2.0));
    hzHeader = field(request, "sampleRateHzInHeader")
                   ? boolean(field(request, "sampleRateHzInHeader"), 0)
                   : round_js(1e9 / renderRate) > 65535;
    if (r.loop || !isDrum) {
      JVal *pe = field(preset, "patchEnvelope"), *rr = field(pe, "rates"),
           *oo = field(pe, "offsets");
      if (pe && pe->type == J_OBJECT) {
        if (rr && rr->type == J_ARRAY) {
          if (rr->count != 6) {
            set_error("Patch envelopes must contain six rates and offsets.");
            goto fail;
          }
          for (i = 0; i < 6; i++) {
            double x = num(rr->items[i], 0);
            if (x < 0 || !isfinite(x)) {
              set_error("Calculated sample position is invalid.");
              goto fail;
            }
            rates[i] = (unsigned char)round_size(x);
          }
        }
        if (oo && oo->type == J_ARRAY) {
          if (oo->count != 6) {
            set_error("Patch envelopes must contain six rates and offsets.");
            goto fail;
          }
          for (i = 0; i < 6; i++) {
            double x = num(oo->items[i], 0);
            if (x < 0 || !isfinite(x)) {
              set_error("Calculated sample position is invalid.");
              goto fail;
            }
            offsets[i] = (unsigned char)round_size(x);
          }
        }
      }
    } else
      memset(rates, 0, sizeof(rates));
    {
      JVal *t = field(preset, "tremolo");
      if (t && t->type != J_NULL) {
        if (t->type != J_OBJECT) {
          snprintf(last_error, sizeof(last_error),
                   "Invalid tremolo settings for instrument: %s.", patchName);
          goto fail;
        }
        trem[0] = (unsigned char)round_js(clampd(fn(t, "sweep", 0), 0, 255));
        trem[1] = (unsigned char)round_js(clampd(fn(t, "rate", 0), 0, 25) *
                                          255 / 25);
        trem[2] =
            (unsigned char)round_js(clampd(fn(t, "depth", 0), 0, 1) * 255);
      }
    }
    if (!encode_patch(out, shortName, patchName, &pcm, r.loop, sustain,
                      r.loop ? r.loopStart : 0, r.loop ? r.loopEnd : 0,
                      renderRate, rootm, low, high, scale, hzHeader, rates,
                      offsets, trem)) {
      if (!last_error[0])
        set_error("Internal GUS patch size calculation failed.");
      goto fail;
    }
  }
  if (last_error[0])
    goto fail;
  free(patchName);
  audio_free(&pcm);
  audio_free(&r.pcm);
  return 1;
fail:
  free(patchName);
  audio_free(&pcm);
  audio_free(&r.pcm);
  free(out->p);
  out->p = NULL;
  out->n = out->cap = 0;
  return 0;
}

unsigned char *gus_generate_json(const char *json, uint32_t length,
                                 uint32_t *out_length) {
  JVal *root = NULL;
  Bytes b;
  unsigned char *result = NULL;
  last_error[0] = 0;
  if (out_length)
    *out_length = 0;
  if (!out_length) {
    set_error("out_length must not be NULL.");
    return NULL;
  }
  if (!json) {
    set_error("JSON request must not be NULL.");
    return NULL;
  }
  if (length == 0) {
    set_error("JSON request must not be empty.");
    return NULL;
  }
  if (length > 64u * 1024u * 1024u) {
    set_error("JSON request exceeds the 64 MiB limit.");
    return NULL;
  }
  root = json_parse(json, length);
  if (!root)
    return NULL;
  if (root->type != J_OBJECT) {
    set_error("JSON request must be an object.");
    jfree(root);
    return NULL;
  }
  memset(&b, 0, sizeof(b));
  if (get_patch_bytes(root, &b) && b.n <= UINT32_MAX) {
    result = b.p;
    *out_length = (uint32_t)b.n;
    b.p = NULL;
  } else if (!last_error[0])
    set_error("Unable to encode GUS patch.");
  free(b.p);
  jfree(root);
  return result;
}
