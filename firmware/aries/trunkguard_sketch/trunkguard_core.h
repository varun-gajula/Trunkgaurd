// TrunkGuard core: calibration, angles, features, thresholds, two small networks, alert logic.
// Plain C++ with no Arduino calls, so the same file runs on the ARIES board and on a PC for testing.
// Needs tg_model.h (made by export_models.py).
#pragma once
#include <math.h>
#include <stdint.h>
#include <string.h>
#include "tg_model.h"

// ---- settings you may change -------------------------------------------------------------
#ifndef TG_THR_FWD
#define TG_THR_FWD 15.0f        // forward lean threshold (deg from calibrated upright)
#define TG_THR_BACK 15.0f       // reclined threshold
#define TG_THR_LAT 12.0f        // left / right lean threshold
#define TG_HYST 3.0f            // hysteresis (deg): a posture is left only when the angle is this much below its threshold
#endif
#ifndef TG_PERSIST
#define TG_PERSIST 30           // alert after the SAME bad posture has been held this many decisions in a row (30 x 0.5 s = 15 s)
#define TG_CLEAR 2              // alert ends after this many consecutive good decisions (1 s)
#endif
#ifndef TG_CTX_ALLOW
#define TG_CTX_ALLOW 0.5f       // smoothed probability needed to say "alerts allowed"
#endif
// Which postures may raise an alert (bit mask over TG_CLS_*). Default: reclined, forward lean, left lean, right lean.
#ifndef TG_ALERT_MASK
#define TG_ALERT_MASK ((1u << TG_CLS_RECLINED) | (1u << TG_CLS_FORWARD_LEAN) | (1u << TG_CLS_LEFT_LEAN) | (1u << TG_CLS_RIGHT_LEAN))
#endif
// 1 = an alert also needs the posture NETWORK to agree with the threshold rule
#ifndef TG_REQUIRE_NET_AGREE
#define TG_REQUIRE_NET_AGREE 0
#endif
// -------------------------------------------------------------------------------------------
#ifndef TG_CAL_STD
#define TG_CAL_STD 0.05f        // calibration stillness limit (g, worst axis). The waist sensor is a little noisier than the upper one.
#endif
#define TG_CALN 150             // calibration window: 5 s at 30 Hz
#define TG_CALRING 450          // samples kept while a pose is held (15 s); the quietest 5 s window is used
#define TG_RAD2DEG 57.29577951f

typedef struct { float a1[3], g1[3], a2[3], g2[3]; } TGRaw;           // one raw sample (g, deg/s)
typedef struct { float t, fu, lu, fl, ll, g1, g2, a1, a2; } TGSamp;   // one processed sample

typedef struct {
  // calibration
  int cal_ok;
  float g0[2][3], f[2][3], m[2][3], bias[2][3];
  TGRaw calbuf[TG_CALRING]; int cal_head, cal_cnt;
  float capA[2][2][3];          // [phase][sensor][axis] mean accel
  float capStd[2];              // [phase] worst-axis std over both sensors
  int captured[2];
  float lean_deg[2];            // measured lean size per sensor
  // run
  TGSamp ring[TG_NC]; int head, count, since;
  float ctx_hist[TG_SMOOTH]; int ctx_n, ctx_pos;
  int thr_class, net_class; float ctx_prob, ctx_smooth; int allowed;
  int cnt, cnt_cls, clr, alert, alert_class;
  float post_f[6], ctx_f[13];
  float flex_up, lat_up, flex_lo, lat_lo;   // latest angles (deg)
} TG;

// ---------- small vector helpers ----------
static inline float tg_dot(const float* a, const float* b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
static inline float tg_norm(const float* a) { return sqrtf(tg_dot(a, a)); }
static inline void tg_unit(const float* a, float* o) { float n = tg_norm(a); if (n < 1e-6f) n = 1.0f; o[0]=a[0]/n; o[1]=a[1]/n; o[2]=a[2]/n; }
static inline void tg_cross(const float* a, const float* b, float* o) {
  o[0] = a[1]*b[2] - a[2]*b[1]; o[1] = a[2]*b[0] - a[0]*b[2]; o[2] = a[0]*b[1] - a[1]*b[0];
}

// ---------- calibration ----------
static inline void tg_cal_reset(TG* s) { s->cal_head = 0; s->cal_cnt = 0; }
static inline void tg_cal_push(TG* s, const TGRaw* r) {
  s->calbuf[s->cal_head] = *r; s->cal_head = (s->cal_head + 1) % TG_CALRING;
  if (s->cal_cnt < TG_CALRING) s->cal_cnt++;
}
static inline const TGRaw* tg_cal_at(const TG* s, int n, int i) {   // i-th of the last n samples
  return &s->calbuf[(s->cal_head - n + i + TG_CALRING * 2) % TG_CALRING];
}
// phase 0 = upright, 1 = lean. Looks at the samples kept while the pose was held (up to 15 s), finds the
// quietest 5 s window in them and uses that. Returns 1 if enough samples were captured.
static inline int tg_cal_capture(TG* s, int phase) {
  int n = s->cal_cnt, w = TG_CALN;
  if (n < (TG_CALN * 4) / 5) { s->captured[phase] = 0; return 0; }
  if (n < w) w = n;
  float best = 1e9f; int bestStart = 0; float bestMean[2][3] = {{0}};
  for (int st = 0; st + w <= n; st += 10) {
    float mean[2][3] = {{0}}, var[2][3] = {{0}};
    for (int i = 0; i < w; i++) {
      const TGRaw* r = tg_cal_at(s, n, st + i);
      for (int k = 0; k < 3; k++) { mean[0][k] += r->a1[k]; mean[1][k] += r->a2[k]; }
    }
    for (int j = 0; j < 2; j++) for (int k = 0; k < 3; k++) mean[j][k] /= w;
    for (int i = 0; i < w; i++) {
      const TGRaw* r = tg_cal_at(s, n, st + i);
      for (int k = 0; k < 3; k++) {
        float d0 = r->a1[k] - mean[0][k], d1 = r->a2[k] - mean[1][k];
        var[0][k] += d0 * d0; var[1][k] += d1 * d1;
      }
    }
    float worst = 0;
    for (int j = 0; j < 2; j++) for (int k = 0; k < 3; k++) { float sd = sqrtf(var[j][k] / w); if (sd > worst) worst = sd; }
    if (worst < best) { best = worst; bestStart = st; memcpy(bestMean, mean, sizeof(mean)); }
  }
  memcpy(s->capA[phase], bestMean, sizeof(bestMean)); s->capStd[phase] = best;
  if (phase == 0) {
    float g1[3] = {0}, g2[3] = {0};
    for (int i = 0; i < w; i++) {
      const TGRaw* r = tg_cal_at(s, n, bestStart + i);
      for (int k = 0; k < 3; k++) { g1[k] += r->g1[k]; g2[k] += r->g2[k]; }
    }
    for (int k = 0; k < 3; k++) { s->bias[0][k] = g1[k] / w; s->bias[1][k] = g2[k] / w; }
  }
  s->captured[phase] = 1; tg_cal_reset(s);
  return 1;
}
// Returns 0 = calibration accepted, otherwise a reason code:
// 1 not still, 2 lean size outside 15-60 deg, 3 gravity magnitude, 4 sensors disagree on lean size, 5 phase missing
static inline int tg_cal_finish(TG* s) {
  s->cal_ok = 0;
  if (!s->captured[0] || !s->captured[1]) return 5;
  if (s->capStd[0] > TG_CAL_STD || s->capStd[1] > TG_CAL_STD) return 1;
  float g0[2][3], g1[2][3];
  for (int i = 0; i < 2; i++) {
    for (int p = 0; p < 2; p++) { float m = tg_norm(s->capA[p][i]); if (m < 0.9f || m > 1.1f) return 3; }
    tg_unit(s->capA[0][i], g0[i]); tg_unit(s->capA[1][i], g1[i]);
    float c = tg_dot(g0[i], g1[i]); if (c > 1) c = 1; if (c < -1) c = -1;
    s->lean_deg[i] = acosf(c) * TG_RAD2DEG;
    if (s->lean_deg[i] < 15.0f || s->lean_deg[i] > 60.0f) return 2;
  }
  if (fabsf(s->lean_deg[0] - s->lean_deg[1]) > 12.0f) return 4;
  for (int i = 0; i < 2; i++) {
    float c = tg_dot(g1[i], g0[i]), f[3];
    for (int k = 0; k < 3; k++) f[k] = g1[i][k] - c * g0[i][k];
    tg_unit(f, s->f[i]);
    for (int k = 0; k < 3; k++) s->g0[i][k] = g0[i][k];
    tg_cross(s->f[i], s->g0[i], s->m[i]);
  }
  s->cal_ok = 1;
  return 0;
}

// ---------- start of run ----------
static inline void tg_begin_run(TG* s) {
  s->head = 0; s->count = 0; s->since = 0; s->ctx_n = 0; s->ctx_pos = 0;
  s->cnt = 0; s->cnt_cls = -1; s->clr = 0; s->alert = 0; s->alert_class = -1;
  s->thr_class = TG_CLS_UPRIGHT; s->net_class = TG_CLS_UPRIGHT; s->ctx_prob = 0; s->ctx_smooth = 0; s->allowed = 0;
}

// ---------- window access ----------
static inline const TGSamp* tg_at(const TG* s, int n, int i) {   // i-th of the last n samples, 0 = oldest
  return &s->ring[(s->head - n + i + TG_NC * 4) % TG_NC];
}

// ---------- features (the same definitions as export_models.py) ----------
static inline void tg_feat_post(const TG* s, float* o) {
  const int n = TG_NP; float sm[6] = {0};
  for (int i = 0; i < n; i++) {
    const TGSamp* p = tg_at(s, n, i);
    sm[0] += p->fu; sm[1] += p->lu; sm[2] += p->fl; sm[3] += p->ll;
  }
  for (int k = 0; k < 4; k++) o[k] = sm[k] / n;
  o[4] = o[0] - o[2]; o[5] = o[1] - o[3];   // mean of a difference = difference of the means
}
static inline void tg_feat_ctx(const TG* s, float* o) {
  // float only (the THEJAS32 has no FPU, so double would be slow); variances use two passes for accuracy
  const int n = TG_NC;
  float mf = 0, ml = 0, ma1 = 0, ma2 = 0, qg1 = 0, qg2 = 0, mxg1 = 0, mxg2 = 0;
  float fu0 = 1e9f, fu1 = -1e9f, lu0 = 1e9f, lu1 = -1e9f, fl0 = 1e9f, fl1 = -1e9f, dF = 0, dL = 0;
  for (int i = 0; i < n; i++) {
    const TGSamp* p = tg_at(s, n, i);
    mf += p->fu - p->fl; ml += p->lu - p->ll; ma1 += p->a1; ma2 += p->a2;
    qg1 += p->g1 * p->g1; qg2 += p->g2 * p->g2;
    if (p->g1 > mxg1) { mxg1 = p->g1; }
    if (p->g2 > mxg2) { mxg2 = p->g2; }
    if (p->fu < fu0) { fu0 = p->fu; }
    if (p->fu > fu1) { fu1 = p->fu; }
    if (p->lu < lu0) { lu0 = p->lu; }
    if (p->lu > lu1) { lu1 = p->lu; }
    if (p->fl < fl0) { fl0 = p->fl; }
    if (p->fl > fl1) { fl1 = p->fl; }
    if (i >= 2) {
      const TGSamp* q = tg_at(s, n, i - 2);
      float dt = p->t - q->t; if (dt < 1e-4f) dt = 1e-4f;
      dF += fabsf((p->fu - p->fl) - (q->fu - q->fl)) / dt;
      dL += fabsf((p->lu - p->ll) - (q->lu - q->ll)) / dt;
    }
  }
  mf /= n; ml /= n; ma1 /= n; ma2 /= n;
  float vf = 0, vl = 0, v1 = 0, v2 = 0;
  for (int i = 0; i < n; i++) {
    const TGSamp* p = tg_at(s, n, i);
    float x;
    x = (p->fu - p->fl) - mf; vf += x * x;
    x = (p->lu - p->ll) - ml; vl += x * x;
    x = p->a1 - ma1; v1 += x * x;
    x = p->a2 - ma2; v2 += x * x;
  }
  o[0] = sqrtf(qg1 / n); o[1] = sqrtf(qg2 / n);
  o[2] = sqrtf(vf / n); o[3] = sqrtf(vl / n);
  o[4] = dF / (n - 2); o[5] = dL / (n - 2);
  o[6] = sqrtf(v1 / n); o[7] = sqrtf(v2 / n);
  o[8] = fu1 - fu0; o[9] = lu1 - lu0; o[10] = fl1 - fl0; o[11] = mxg1; o[12] = mxg2;
}

// ---------- networks ----------
static const float* const TG_POST_W[3] = {TG_POST_W0, TG_POST_W1, TG_POST_W2};
static const float* const TG_POST_B[3] = {TG_POST_B0, TG_POST_B1, TG_POST_B2};
static const float* const TG_CTX_W[3] = {TG_CTX_W0, TG_CTX_W1, TG_CTX_W2};
static const float* const TG_CTX_B[3] = {TG_CTX_B0, TG_CTX_B1, TG_CTX_B2};

static inline void tg_mlp(const float* x, const float* mean, const float* scale, int nl, const int* sizes,
                          const float* const* W, const float* const* B, float* out) {
  float a[16], b[16];
  for (int i = 0; i < sizes[0]; i++) a[i] = (x[i] - mean[i]) / scale[i];
  for (int l = 0; l < nl; l++) {
    int ni = sizes[l], no = sizes[l + 1];
    for (int j = 0; j < no; j++) {
      float acc = B[l][j];
      for (int i = 0; i < ni; i++) acc += a[i] * W[l][i * no + j];
      b[j] = (l < nl - 1 && acc < 0) ? 0 : acc;
    }
    for (int j = 0; j < no; j++) a[j] = b[j];
  }
  for (int j = 0; j < sizes[nl]; j++) out[j] = a[j];
}
static inline int tg_post_net(const float* f6) {
  float o[5]; tg_mlp(f6, TG_POST_MEAN, TG_POST_SCALE, TG_POST_NLAYERS, TG_POST_SIZES, TG_POST_W, TG_POST_B, o);
  int best = 0; for (int i = 1; i < 5; i++) if (o[i] > o[best]) best = i;
  return best;
}
static inline float tg_ctx_net(const float* f13) {   // probability that alerts are allowed
  float o[1]; tg_mlp(f13, TG_CTX_MEAN, TG_CTX_SCALE, TG_CTX_NLAYERS, TG_CTX_SIZES, TG_CTX_W, TG_CTX_B, o);
  return 1.0f / (1.0f + expf(-o[0]));
}

// ---------- threshold rule: dominant axis wins; prev = previous class for hysteresis (-1 = none) ----------
static inline int tg_rule(float flex, float lat, int prev) {
  float tf = TG_THR_FWD  - (prev == TG_CLS_FORWARD_LEAN ? TG_HYST : 0);
  float tb = TG_THR_BACK - (prev == TG_CLS_RECLINED ? TG_HYST : 0);
  float tl = TG_THR_LAT  - ((prev == TG_CLS_LEFT_LEAN || prev == TG_CLS_RIGHT_LEAN) ? TG_HYST : 0);
  float fe = flex > 0 ? flex - tf : -flex - tb;
  float le = fabsf(lat) - tl;
  if (fe <= 0 && le <= 0) return TG_CLS_UPRIGHT;
  if (le > fe) return lat > 0 ? TG_CLS_RIGHT_LEAN : TG_CLS_LEFT_LEAN;
  return flex > 0 ? TG_CLS_FORWARD_LEAN : TG_CLS_RECLINED;
}

// ---------- one decision (every 0.5 s) ----------
static inline void tg_decide(TG* s) {
  tg_feat_post(s, s->post_f);
  tg_feat_ctx(s, s->ctx_f);
  float flex = (s->post_f[0] + s->post_f[2]) / 2, lat = (s->post_f[1] + s->post_f[3]) / 2;
  s->thr_class = tg_rule(flex, lat, s->thr_class);
  s->net_class = tg_post_net(s->post_f);
  s->ctx_prob = tg_ctx_net(s->ctx_f);
  s->ctx_hist[s->ctx_pos] = s->ctx_prob; s->ctx_pos = (s->ctx_pos + 1) % TG_SMOOTH;
  if (s->ctx_n < TG_SMOOTH) s->ctx_n++;
  float sm = 0; for (int i = 0; i < s->ctx_n; i++) sm += s->ctx_hist[i];
  s->ctx_smooth = sm / s->ctx_n;
  s->allowed = s->ctx_smooth >= TG_CTX_ALLOW;
  int cls = s->thr_class;
  // posture timer: counts decisions in which the SAME alert-worthy posture is held (the context gate does not stop the timer,
  // so the alert comes 15 s after the posture starts, not 15 s after the gate recovers)
  int cand = ((TG_ALERT_MASK >> cls) & 1u) && (!TG_REQUIRE_NET_AGREE || s->net_class == cls);
  if (cand) { if (cls == s->cnt_cls) s->cnt++; else { s->cnt = 1; s->cnt_cls = cls; } }
  else { s->cnt = 0; s->cnt_cls = -1; }
  // the alert itself needs the context gate to say "allowed" (still / desk work, not walking or reaching)
  int good = cand && s->allowed;
  if (good) s->clr = 0; else s->clr++;
  if (!s->alert && s->cnt >= TG_PERSIST && s->allowed) { s->alert = 1; s->alert_class = cls; }
  if (s->alert && (s->clr >= TG_CLEAR || cls != s->alert_class)) { s->alert = 0; }
}

// ---------- push one raw sample (g, deg/s). Returns 1 when a new decision was made. ----------
static inline int tg_push(TG* s, float t_s, const TGRaw* r) {
  float v1[3], v2[3];
  tg_unit(r->a1, v1); tg_unit(r->a2, v2);
  TGSamp* p = &s->ring[s->head];
  p->t = t_s;
  p->fu = atan2f(tg_dot(v1, s->f[0]), tg_dot(v1, s->g0[0])) * TG_RAD2DEG;
  p->lu = atan2f(tg_dot(v1, s->m[0]), tg_dot(v1, s->g0[0])) * TG_RAD2DEG;
  p->fl = atan2f(tg_dot(v2, s->f[1]), tg_dot(v2, s->g0[1])) * TG_RAD2DEG;
  p->ll = atan2f(tg_dot(v2, s->m[1]), tg_dot(v2, s->g0[1])) * TG_RAD2DEG;
  float d1[3] = {r->g1[0] - s->bias[0][0], r->g1[1] - s->bias[0][1], r->g1[2] - s->bias[0][2]};
  float d2[3] = {r->g2[0] - s->bias[1][0], r->g2[1] - s->bias[1][1], r->g2[2] - s->bias[1][2]};
  p->g1 = tg_norm(d1); p->g2 = tg_norm(d2); p->a1 = tg_norm(r->a1); p->a2 = tg_norm(r->a2);
  s->flex_up = p->fu; s->lat_up = p->lu; s->flex_lo = p->fl; s->lat_lo = p->ll;
  s->head = (s->head + 1) % TG_NC;
  if (s->count < TG_NC) s->count++;
  s->since++;
  if (s->count >= TG_NC && s->since >= TG_STEP) { s->since = 0; tg_decide(s); return 1; }
  return 0;
}