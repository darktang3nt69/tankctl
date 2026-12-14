#pragma once
#include "tankctl/arbitration.h"
#include "tankctl/ceiling.h"
#include "tankctl/config.h"
#include "tankctl/override.h"
#include "tankctl/timetrust.h"
namespace tankctl {
constexpr int kMaxRelays = 8, kMaxEvents = 32;
enum class EvType : uint8_t { RelayChanged, OverrideStarted, OverrideEnded, CutoffTripped, CutoffRearmed,
                              TimeTrusted, TimeUntrusted, TimeCorrected, RtcDriftLarge, ConfigApplied };
struct Event { EvType type; int8_t relay; bool on; uint8_t reason /*Reason for RelayChanged; OverrideEnded: 0 expired, 1 cancelled*/; };
struct TickIn { uint64_t mono_ms; RtcReading rtc; int64_t build_utc_s; int32_t local_sod_s; uint8_t local_dow; };  // local_* used only when trusted
struct RelayState { bool on; Reason reason; bool latched, override_active; };

// Pure, allocation-free. All time comes in through TickIn; all effects come out as relay(i) + drain()ed events.
class Core {
 public:
  bool apply_config(const Config& c);                       // false (old config kept) if validate() finds errors
  OvRes set_override(int relay, bool on, uint32_t ttl_s, uint32_t id, bool rearm, uint64_t mono_ms);   // Latched unless rearm
  bool cancel_override(int relay);
  bool rearm(int relay);
  void time_sntp(int64_t sntp_utc_s, int64_t rtc_utc_s);
  void time_manual();
  void tick(const TickIn& in);
  int drain(Event* out, int max);                           // oldest first; overflow drops new events (ponytail: ring if loss matters)
  int n_relays() const { return cfg_.n_relays; }
  const RelayState& relay(int i) const { return rt_[i].st; }
  bool time_trusted() const { return tt_.trusted; }
 private:
  struct Rt { Override ov; CeilingState ceil; bool sched_prev, seen, last_on; Reason last_reason; RelayState st; };
  void push(EvType t, int r, bool on, uint8_t reason);
  void time_event(TimeEvt e);
  Config cfg_{}; bool cfg_ok_ = false;
  Rt rt_[kMaxRelays]{}; TimeTrust tt_{};
  Event ev_[kMaxEvents]{}; int n_ev_ = 0;
};
}
