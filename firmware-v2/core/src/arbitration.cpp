#include "tankctl/arbitration.h"
namespace tankctl {
Decision arbitrate(const RelayCfg& c, const RelayCtx& x) {
  if (x.latched)         return {false, Reason::CutoffLatched};
  if (!x.config_valid)   return {c.fail_safe_on, Reason::ConfigInvalid};
  if (x.override_active) return {x.override_on, Reason::Override};
  if (c.manual)          return {c.manual_on, Reason::ManualHold};
  if (c.has_schedule) {
    if (!x.time_trusted) return {c.fail_safe_on, Reason::FailSafe};
    return {schedule_active(c.sched, x.sod_s, x.dow), Reason::Schedule};
  }
  return {c.default_on, Reason::Default};
}
}
