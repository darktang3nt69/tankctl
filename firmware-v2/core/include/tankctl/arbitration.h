#pragma once
#include "tankctl/schedule.h"
namespace tankctl {
enum class Reason : uint8_t { CutoffLatched, ConfigInvalid, Override, ManualHold, FailSafe, Schedule, Default };
struct RelayCfg { bool default_on, fail_safe_on, manual, manual_on; bool has_schedule; Schedule sched; };
struct RelayCtx {
  bool latched, config_valid, override_active, override_on, time_trusted;
  int32_t sod_s; uint8_t dow;                         // valid iff time_trusted
};
struct Decision { bool on; Reason reason; };
// First match wins: latch > invalid config > override > manual hold > untrusted-time fail-safe > schedule > default (03 §3)
Decision arbitrate(const RelayCfg& c, const RelayCtx& x);
}
