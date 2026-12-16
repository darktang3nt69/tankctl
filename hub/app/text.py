"""The words in a notification: what happened, what it means for the tank, and what to do about it."""

TITLES = {"Cutoff tripped": "Switched off for safety", "Time untrusted": "Tank clock not set", "Config invalid": "Settings problem",
          "Sensor invalid": "Sensor not working", "Connection fault": "Cannot connect to the tank"}

# rule type -> (what it means, what to do)
GUIDE = {
    "device_offline": (["The hub cannot reach the tank, so you cannot see or switch anything from the app.",
                        "The tank keeps running its own timers as long as it has power."],
                       ["Check the board has power.", "Check your Wi-Fi router is on.", "Look at the pump: if it has stopped, power it directly."]),
    "connection_fault": (["Something answers at the tank's address, but the hub will not trust it.", "Nothing is being sent to it."],
                         ["If you reset or replaced the board, add the tank again.", "Check the tank's address under Edit tank."]),
    "temp_range": (["The water is outside the range you set."],
                   ["Check the water with a thermometer.", "Check the heater, the lamp and the room temperature."]),
    "tds_range": (["Dissolved solids in the water are outside the range you set."],
                  ["Test the water.", "Think about a water change."]),
    "sensor_invalid": (["The tank has stopped getting readings from this sensor, so limits on it cannot warn you."],
                       ["Check the sensor's plug and cable.", "Check the pin chosen under Schedule and pins."]),
    "cutoff_tripped": (["It ran longer than its auto-off time, so the tank switched it off and is keeping it off."],
                       ["Check the equipment.", "Open the tank in the app and press Re-enable.",
                        "If this was expected, set a longer auto-off under Schedule and pins."]),
    "time_untrusted": (["Timers cannot run without the right time. Each output stays in its safe position until the clock is set."],
                       ["Check the board has internet access, so it can fetch the time.", "Check the clock module's battery, if fitted."]),
    "config_invalid": (["The tank is running in its safe mode and ignoring timers."],
                       ["Open Schedule and pins and save the settings again."]),
    "wifi_weak": (["The signal is weak, so the tank may drop off the network."],
                  ["Move the router or the board closer.", "Keep the board's antenna clear of water and metal."]),
    "feed_missed": (["The fish were not fed at this time. It will not be made up later."],
                    ["Feed by hand, or press Feed now.", "Check the feeder has food and moves freely."]),
    "maintenance_due": (["This is the reminder you set."],
                        ["When you are ready, open the tank and press Start maintenance.", "It pauses the pump and feeding for you."]),
}

def title(n):
    name = n["rule"]["name"]
    return f"{n['tank_name']}: {TITLES.get(name, name)}"

def _lasted(s):
    m = int(s // 60)
    if m < 1: return "under a minute"
    h, m = divmod(m, 60)
    return f"{h} h {m} min" if h else f"{m} min"

def compose(n, bold=lambda s: s):
    """The message body. bold wraps the section headings (Discord understands **)."""
    guide = GUIDE.get(n["rule"].get("type"))
    if n["kind"] == "resolved":
        since = n.get("since")
        return n["message"] + (f"\nLasted {_lasted(n['ts'] - since)}." if since else "")
    if not guide: return n["message"]
    means, todo = guide
    part = lambda head, lines: [bold(head), *(f"• {x}" for x in lines), ""]
    lines = [*part("What happened", [n["message"]]), *part("What it means", means), *part("What to do", todo)]
    if n["kind"] == "renotify": lines.append("This is a reminder: it is still going on.")
    return "\n".join(lines).strip()
