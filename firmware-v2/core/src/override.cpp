#include "tankctl/override.h"
namespace tankctl {
OvRes ov_set(Override& o, bool on, uint32_t ttl_s, uint32_t id, uint64_t now) {
  if (ttl_s < 1 || ttl_s > 86400) return OvRes::BadTtl;
  if (o.active && id != 0 && id == o.id) return OvRes::Same;
  const bool was = o.active;
  o = {true, on, id, now + (uint64_t)ttl_s * 1000};
  return was ? OvRes::Replaced : OvRes::Started;
}

OvEnd ov_tick(Override& o, uint64_t now) {
  if (!o.active || now < o.until_ms) return OvEnd::None;
  o.active = false;
  return OvEnd::Expired;
}

bool ov_cancel(Override& o) { const bool was = o.active; o.active = false; return was; }
}
