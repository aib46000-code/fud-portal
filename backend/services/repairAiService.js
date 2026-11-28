'use strict';
/**
 * Phone Repair AI Troubleshooter Service – FUD Portal
 *
 * Provides preliminary, safe, non-destructive troubleshooting assessments
 * for smartphone hardware and software faults.
 *
 * SAFETY PRINCIPLES:
 * - AI assessment is strictly PRELIMINARY and NOT a confirmed hardware diagnosis.
 * - Always state that final diagnosis must be confirmed by a qualified technician.
 * - Never provide hazardous instructions (no battery puncturing, heating, dismantling).
 * - Severe hazards (swollen battery, smoke, burning smell, electrical sparks) trigger
 *   an immediate "safety_warning" urgency recommending stopping use immediately.
 */
const logger = require('../utils/logger');

// ── Urgency Levels ────────────────────────────────────────────────────────────
const VALID_URGENCIES = ['low', 'normal', 'high', 'safety_warning'];

/**
 * Heuristic Expert Knowledge Base for Built-in Troubleshooting
 */
function generateHeuristicAssessment({ problem_type = '', phone_model = '', imei = '', description = '', incident = '' }) {
  const descLower = (description || '').toLowerCase();
  const probLower = (problem_type || '').toLowerCase();
  const incLower  = (incident || '').toLowerCase();
  const combined  = `${probLower} ${descLower} ${incLower}`;

  // ── 1. Critical Safety Risk Detection ────────────────────────────────────────
  const isSwollen = combined.includes('swollen') || combined.includes('bloat') || combined.includes('bulg') || combined.includes('expanded');
  const isBurning = combined.includes('smoke') || combined.includes('burning') || combined.includes('burnt') || combined.includes('spark') || combined.includes('fire');
  const isSevereHeat = combined.includes('extremely hot') || combined.includes('overheating') || combined.includes('scalding') || combined.includes('too hot to touch');
  const isLiquidRisk = (incLower.includes('liquid') || incLower.includes('water') || combined.includes('water') || combined.includes('liquid')) && (combined.includes('turn on') || combined.includes('charging') || combined.includes('smoke'));

  if (isSwollen || isBurning || (isSevereHeat && combined.includes('battery'))) {
    return {
      summary: `Preliminary assessment for ${phone_model || 'device'}: High-risk physical battery/electrical anomaly detected (${isSwollen ? 'potential battery swelling' : 'thermal/electrical hazard'}).`,
      possible_causes: [
        'Lithium-ion battery internal degradation or gas expansion',
        'Severe short-circuit in power management IC (PMIC)',
        'Thermal runaway risk due to damaged battery cell structure'
      ],
      safe_checks: [
        'IMMEDIATELY disconnect device from any charging cable or power bank.',
        'Power off the device immediately if safely possible and do not attempt to turn it on.',
        'Place the device in a cool, non-flammable location away from flammable materials.',
        'DO NOT apply pressure, press on the screen, or attempt to puncture/open the battery casing.'
      ],
      recommended_action: 'Immediate professional technician intervention required for safe battery removal and hazardous component replacement.',
      urgency: 'safety_warning'
    };
  }

  // ── 2. Screen / Display Problems ──────────────────────────────────────────
  if (probLower.includes('screen') || probLower.includes('display') || combined.includes('lcd') || combined.includes('oled') || combined.includes('cracked') || combined.includes('touch') || combined.includes('flicker') || combined.includes('lines on')) {
    const isDropped = incLower.includes('drop') || combined.includes('dropped') || combined.includes('fall');
    const isBlackScreen = combined.includes('black') || combined.includes('blank') || combined.includes('no display');
    const isTouchIssue = combined.includes('touch') || combined.includes('ghost') || combined.includes('unresponsive');

    const causes = [];
    if (isDropped) causes.push('Physical fracture or separation of the digitizer/OLED layer following impact');
    if (isBlackScreen) causes.push('Dislodged or severed display flex cable connection to the motherboard');
    if (isTouchIssue) causes.push('Defective touch digitizer matrix or display driver IC failure');
    if (!causes.length) causes.push('Display panel degradation or backlight/inverter circuit malfunction');

    return {
      summary: `Preliminary assessment for ${phone_model || 'device'}: Screen / Display irregularity detected${isDropped ? ' following physical impact' : ''}.`,
      possible_causes: causes,
      safe_checks: [
        'Inspect the glass surface carefully for micro-cracks or pressure points.',
        'Perform a safe soft reboot (holding Power + Volume Down for 10 seconds) to rule out system UI freeze.',
        'Check if the phone still vibrates, rings, or responds to charging sounds while the screen is off.'
      ],
      recommended_action: 'Technician inspection to test the display connector and replace the screen assembly if damaged.',
      urgency: isBlackScreen ? 'normal' : 'low'
    };
  }

  // ── 3. Battery & Power / Draining Problems ──────────────────────────────────
  if (probLower.includes('battery') || combined.includes('drain') || combined.includes('dying fast') || combined.includes('battery life') || combined.includes('percentage jump')) {
    return {
      summary: `Preliminary assessment for ${phone_model || 'device'}: Battery capacity degradation or power regulation issue observed.`,
      possible_causes: [
        'Chemical capacity loss in lithium battery cells due to charge cycles',
        'Background application parasitic drain or corrupted battery calibration statistics',
        'Faulty fuel-gauge sensor reporting inaccurate battery percentages'
      ],
      safe_checks: [
        'Check battery health / usage statistics in device settings for abnormal background app consumption.',
        'Perform a complete battery recalibration cycle (drain to 0%, charge uninterrupted to 100% using certified adapter).',
        'Inspect device for any subtle bulging or push-out against the back cover or screen.'
      ],
      recommended_action: 'Technician battery health test and certified battery replacement if capacity is below 80%.',
      urgency: 'low'
    };
  }

  // ── 4. Charging & Port Problems ───────────────────────────────────────────
  if (probLower.includes('charging') || combined.includes('charge') || combined.includes('port') || combined.includes('cable loose') || combined.includes('slow charge') || combined.includes('moisture in port')) {
    return {
      summary: `Preliminary assessment for ${phone_model || 'device'}: Charging circuit or port physical connectivity issue identified.`,
      possible_causes: [
        'Pocket lint or debris obstruction inside the USB-C / Lightning charging port',
        'Oxidation, bent contact pins, or loose solder joints on the charging sub-board (dock flex)',
        'Defective charging cable, adapter, or charging IC (Tristar/Hydra/PMIC) fault'
      ],
      safe_checks: [
        'Inspect the port under good light; gently remove loose dry lint using a non-conductive wooden/plastic toothpick.',
        'Test with a known-working, certified cable and wall power adapter.',
        'Avoid wiggling the cable with force as this can damage internal solder pads.'
      ],
      recommended_action: 'Technician port inspection, ultrasonic cleaning, or sub-board dock replacement.',
      urgency: 'normal'
    };
  }

  // ── 5. Phone Won't Turn On / Dead Device ───────────────────────────────────
  if (probLower.includes('turn on') || probLower.includes('power') || combined.includes('won\'t turn on') || combined.includes('dead') || combined.includes('no power') || combined.includes('wont turn on')) {
    const hadLiquid = incLower.includes('liquid') || incLower.includes('water') || combined.includes('water');
    return {
      summary: `Preliminary assessment for ${phone_model || 'device'}: Complete power failure / boot failure${hadLiquid ? ' following liquid exposure' : ''}.`,
      possible_causes: [
        'Deep battery discharge below boot threshold voltage',
        'Corrupted bootloader or system firmware crash',
        hadLiquid ? 'Liquid corrosion causing short-circuit on main power rails (V_BAT / V_SYS)' : 'Motherboard power management IC (PMIC) or shorted decoupling capacitor'
      ],
      safe_checks: [
        'Connect to a wall charger for at least 30 minutes without attempting to turn it on immediately.',
        'Attempt a forced recovery restart (Power + Volume Down / Volume Up held for 15-20 seconds).',
        hadLiquid ? 'DO NOT charge the device if liquid exposure occurred recently.' : 'Check if the phone is recognized when connected to a computer via USB.'
      ],
      recommended_action: 'Technician motherboard diagnostic and DC power supply current draw analysis.',
      urgency: hadLiquid ? 'high' : 'normal'
    };
  }

  // ── 6. Liquid / Water Damage ──────────────────────────────────────────────
  if (incLower.includes('liquid') || incLower.includes('water') || combined.includes('dropped in water') || combined.includes('wet') || combined.includes('liquid')) {
    return {
      summary: `Preliminary assessment for ${phone_model || 'device'}: Liquid ingress and corrosion hazard detected.`,
      possible_causes: [
        'Moisture ingress bridging SMD components on logic board',
        'Rapid electrolysis corrosion on power lines and flex connector contacts',
        'Short-circuit in camera, display, or charging dock sub-modules'
      ],
      safe_checks: [
        'Keep the device powered OFF completely. Do NOT attempt to turn it on.',
        'DO NOT connect the phone to any charger or power source.',
        'Wipe the exterior dry with a clean cloth. Do NOT use heat guns or hair dryers (which push moisture deeper).',
        'DO NOT rely on raw rice (dust can clog ports and it does not halt internal corrosion).'
      ],
      recommended_action: 'Immediate technician ultrasonic motherboard cleaning and chemical corrosion treatment.',
      urgency: 'high'
    };
  }

  // ── 7. Camera Problems ────────────────────────────────────────────────────
  if (probLower.includes('camera') || combined.includes('camera') || combined.includes('lens') || combined.includes('blurry photo') || combined.includes('black camera') || combined.includes('focus')) {
    return {
      summary: `Preliminary assessment for ${phone_model || 'device'}: Camera sensor, optical lens, or image signal processor (ISP) fault.`,
      possible_causes: [
        'Voice coil motor (VCM) optical image stabilization (OIS) failure from impact or vibration',
        'Cracked or smudged external sapphire/glass camera protective lens',
        'Camera app cache corruption or disconnected camera sensor flex ribbon'
      ],
      safe_checks: [
        'Clean the camera lens glass gently with a clean microfiber cloth.',
        'Clear camera app cache and data in Settings > Apps > Camera.',
        'Test whether the problem affects both Front and Rear cameras or only one module.'
      ],
      recommended_action: 'Technician module testing and replacement of individual camera assembly or lens glass.',
      urgency: 'low'
    };
  }

  // ── 8. Speaker / Microphone Audio Problems ────────────────────────────────
  if (probLower.includes('speaker') || probLower.includes('mic') || combined.includes('audio') || combined.includes('no sound') || combined.includes('cannot hear') || combined.includes('earpiece') || combined.includes('muffled')) {
    return {
      summary: `Preliminary assessment for ${phone_model || 'device'}: Audio transducer / acoustic mesh obstruction or hardware defect.`,
      possible_causes: [
        'Acoustic mesh clogged with dust, sweat, or debris',
        'Blown speaker diaphragm or dislodged earpiece connector',
        'Audio codec IC failure or stuck headphone jack mode'
      ],
      safe_checks: [
        'Gently clean speaker/earpiece grilles with a soft, dry toothbrush.',
        'Toggle Bluetooth OFF to ensure audio is not routed to a paired wireless device.',
        'Test voice recording in Voice Memos / Recorder app to isolate microphone hardware vs network call quality.'
      ],
      recommended_action: 'Technician acoustic mesh cleaning, earpiece/loudspeaker replacement, or audio IC repair.',
      urgency: 'low'
    };
  }

  // ── 9. Network / SIM / Connectivity Problems ──────────────────────────────
  if (probLower.includes('network') || probLower.includes('sim') || combined.includes('no service') || combined.includes('emergency calls') || combined.includes('wifi') || combined.includes('bluetooth') || combined.includes('signal')) {
    return {
      summary: `Preliminary assessment for ${phone_model || 'device'}: Cellular baseband, SIM tray reader, or RF antenna circuit irregularity.`,
      possible_causes: [
        'Oxidized or bent SIM tray contact pins',
        'Cellular baseband firmware crash or corrupted APN network settings',
        'Damaged coaxial RF antenna cable or baseband power management chip'
      ],
      safe_checks: [
        'Eject SIM tray, inspect SIM card for scratches/dirt, and re-seat properly.',
        'Toggle Airplane Mode ON for 10 seconds, then OFF.',
        'Reset Network Settings in phone system menu (Settings > System > Reset > Reset Network).'
      ],
      recommended_action: 'Technician baseband / IMEI verification and antenna circuit diagnostics.',
      urgency: 'normal'
    };
  }

  // ── 10. Software / Bootloop / Crashing Problems ────────────────────────────
  if (probLower.includes('software') || combined.includes('bootloop') || combined.includes('stuck on logo') || combined.includes('freeze') || combined.includes('crashing') || combined.includes('virus') || combined.includes('slow')) {
    return {
      summary: `Preliminary assessment for ${phone_model || 'device'}: Operating system software instability, partition corruption, or storage failure.`,
      possible_causes: [
        'Corrupted system cache or interrupted OS update',
        'Internal UFS/eMMC flash storage memory exhaustion or bad blocks',
        'Incompatible background application causing system server crash loop'
      ],
      safe_checks: [
        'Attempt to boot into Safe Mode (disables 3rd-party apps temporarily).',
        'Boot into Recovery Mode and perform "Wipe Cache Partition" (does not delete personal data).',
        'Ensure at least 10% free internal storage is maintained.'
      ],
      recommended_action: 'Technician OS reflash / firmware reinstallation and storage health analysis.',
      urgency: 'normal'
    };
  }

  // ── 11. General / Other ───────────────────────────────────────────────────
  return {
    summary: `Preliminary assessment for ${phone_model || 'device'}: General hardware or software irregularity reported in ${problem_type || 'device'}.`,
    possible_causes: [
      'Component wear and tear or micro-connection degradation',
      'Intermittent circuit resistance or sensor calibration mismatch',
      'Firmware incompatibility or background process conflict'
    ],
    safe_checks: [
      'Restart the phone and verify if the issue persists in safe mode.',
      'Inspect physical exterior for visible damage, loose panels, or debris in ports.',
      'Backup important data to cloud/PC if the phone is currently operational.'
    ],
    recommended_action: 'Schedule in-person technician diagnostic inspection for bench testing.',
    urgency: 'normal'
  };
}

/**
 * Validates and sanitizes structured assessment object
 */
function sanitizeAssessment(raw, fallbackParams) {
  if (!raw || typeof raw !== 'object') {
    return generateHeuristicAssessment(fallbackParams);
  }

  const summary = typeof raw.summary === 'string' && raw.summary.trim()
    ? raw.summary.trim().slice(0, 500)
    : `Preliminary assessment for ${fallbackParams.phone_model || 'device'}.`;

  const possible_causes = Array.isArray(raw.possible_causes) && raw.possible_causes.length
    ? raw.possible_causes.filter(c => typeof c === 'string' && c.trim()).map(c => c.trim().slice(0, 250)).slice(0, 6)
    : ['General component wear or intermittent connection fault'];

  const safe_checks = Array.isArray(raw.safe_checks) && raw.safe_checks.length
    ? raw.safe_checks.filter(c => typeof c === 'string' && c.trim()).map(c => c.trim().slice(0, 250)).slice(0, 6)
    : ['Perform a standard device restart to check if the symptom persists.', 'Inspect exterior for visible physical damage.'];

  const recommended_action = typeof raw.recommended_action === 'string' && raw.recommended_action.trim()
    ? raw.recommended_action.trim().slice(0, 300)
    : 'Technician inspection recommended for definitive component diagnosis.';

  let urgency = typeof raw.urgency === 'string' ? raw.urgency.toLowerCase().trim() : 'normal';
  if (!VALID_URGENCIES.includes(urgency)) {
    urgency = 'normal';
  }

  return {
    summary,
    possible_causes,
    safe_checks,
    recommended_action,
    urgency,
  };
}

/**
 * Main Troubleshooting Function (Heuristic Engine)
 *
 * Uses the built-in expert knowledge base for all assessments.
 * No external AI API call is made in this implementation.
 * If AI_API_KEY is configured, it is reserved for a future external integration
 * but does NOT activate any real external provider currently.
 *
 * This function ALWAYS uses the local heuristic engine. The result is
 * validated and sanitized by sanitizeAssessment() before return.
 */
async function analyzePhoneProblem({ problem_type, phone_model, imei, description, incident }) {
  const params = { problem_type, phone_model, imei, description, incident };

  // Always use the built-in heuristic diagnostic engine.
  // No external HTTP call is made — this is by design for safety and reliability.
  logger.info(`[RepairAI] Running heuristic diagnostic engine for: ${problem_type || 'unknown'} on ${phone_model || 'unknown device'}`);

  const assessment = generateHeuristicAssessment(params);
  return sanitizeAssessment(assessment, params);
}

module.exports = {
  analyzePhoneProblem,
  generateHeuristicAssessment,
  sanitizeAssessment,
  VALID_URGENCIES,
};
