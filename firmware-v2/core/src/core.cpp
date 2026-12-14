#include "tankctl/core.h"
#include <cstring>
namespace tankctl {

void Core::push(EvType t, int r, bool on, uint8_t reason) {
  if (n_ev_ < kMaxEvents) ev_[n_ev_++] = {t, (int8_t)r, on, reason};
}

void Core::time_event(TimeEvt e) {
  switch (e) {
    case TimeEvt::Trusted:    push(EvType::TimeTrusted, -1, false, 0); break;
    case TimeEvt::Untrusted:  push(EvType::TimeUntrusted, -1, false, 0); break;
    case TimeEvt::Corrected:  push(EvType::TimeCorrected, -1, false, 0); break;
    case TimeEvt::DriftLarge: push(EvType::RtcDriftLarge, -1, false, 0); break;
    case TimeEvt::None: break;
  }
}

bool Core::apply_config(const Config& c) {
  CfgErr e[1];
  if (validate(c, e, 1)) return false;
  for (int i = 0; i < kMaxRelays; i++) {                // runtime survives only for the same relay name at the same index
    const bool keep = cfg_ok_ && i < cfg_.n_relays && i < c.n_relays && !strcmp(cfg_.relays[i].name, c.relays[i].name);
    if (!keep) rt_[i] = Rt{};
  }
  cfg_ = c; cfg_ok_ = true;
  push(EvType::ConfigApplied, -1, false, 0);
  return true;
}

OvRes Core::set_override(int i, bool on, uint32_t ttl_s, uint32_t id, bool rearm_, uint64_t now) {
  if (i < 0 || i >= cfg_.n_relays) return OvRes::NoRelay;
  if (ttl_s < 1 || ttl_s > 86400) return OvRes::BadTtl;
  Rt& r = rt_[i];
  if (r.ceil.latched) {
    if (!rearm_) return OvRes::Latched;
    ceiling_rearm(r.ceil); push(EvType::CutoffRearmed, i, false, 0);
  }
  const OvRes res = ov_set(r.ov, on, ttl_s, id, now);
  if (res == OvRes::Started || res == OvRes::Replaced) push(EvType::OverrideStarted, i, on, 0);
  return res;
}

bool Core::cancel_override(int i) {
  if (i < 0 || i >= cfg_.n_relays || !ov_cancel(rt_[i].ov)) return false;
  push(EvType::OverrideEnded, i, false, 1);
  return true;
}

bool Core::rearm(int i) {
  if (i < 0 || i >= cfg_.n_relays || !rt_[i].ceil.latched) return false;
  ceiling_rearm(rt_[i].ceil); push(EvType::CutoffRearmed, i, false, 0);
  return true;
}

void Core::time_sntp(int64_t sntp, int64_t rtc) { time_event(tt_sntp(tt_, sntp, rtc)); }
void Core::time_manual() { time_event(tt_manual(tt_)); }

void Core::tick(const TickIn& in) {
  time_event(tt_rtc(tt_, in.rtc, in.mono_ms, in.build_utc_s));
  for (int i = 0; i < cfg_.n_relays; i++) {
    Rt& r = rt_[i]; const RelaySpec& sp = cfg_.relays[i];
    if (ov_tick(r.ov, in.mono_ms) == OvEnd::Expired) push(EvType::OverrideEnded, i, false, 0);

    if (sp.has_schedule && !sp.manual && tt_.trusted) {          // a latch also releases on the next schedule on-edge
      const bool cur = schedule_active(sp.sched, in.local_sod_s, in.local_dow);
      if (cur && !r.sched_prev && r.ceil.latched) { ceiling_rearm(r.ceil); push(EvType::CutoffRearmed, i, false, 0); }
      r.sched_prev = cur;
    }

    const RelayCfg rc{sp.default_on, sp.fail_safe_on, sp.manual, sp.manual_on, sp.has_schedule, sp.sched};
    const RelayCtx x{r.ceil.latched, cfg_ok_, r.ov.active, r.ov.on, tt_.trusted, in.local_sod_s, in.local_dow};
    Decision d = arbitrate(rc, x);
    if (ceiling_update(r.ceil, d.on, in.mono_ms, effective_ceiling_s(sp.kind, sp.ceiling_s))) {
      d = {false, Reason::CutoffLatched}; push(EvType::CutoffTripped, i, false, 0);
    }
    r.st = {d.on, d.reason, r.ceil.latched, r.ov.active};
    if (!r.seen || d.on != r.last_on || d.reason != r.last_reason) {
      r.seen = true; r.last_on = d.on; r.last_reason = d.reason;
      push(EvType::RelayChanged, i, d.on, (uint8_t)d.reason);
    }
  }
}

int Core::drain(Event* out, int max) {
  const int k = n_ev_ < max ? n_ev_ : max;
  for (int i = 0; i < k; i++) out[i] = ev_[i];
  for (int i = k; i < n_ev_; i++) ev_[i - k] = ev_[i];
  n_ev_ -= k;
  return k;
}
}
