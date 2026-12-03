/// Pure Dart engine that identifies a chord from a set of fretted strings.
///
/// The user marks which strings are pressed at which fret on a standard
/// six-string guitar (EADGBE). From those frets we derive the sounding pitch
/// classes and match them against a catalogue of chord qualities.
library;

import 'chord_theory.dart';

/// Pitch class names in chromatic order starting at C.
const pitchClassNames = [
  'C',
  'C♯',
  'D',
  'E♭',
  'E',
  'F',
  'F♯',
  'G',
  'A♭',
  'A',
  'B♭',
  'B',
];

/// A chord quality template: intervals from the root plus the degree labels.
class ChordQualityTemplate {
  const ChordQualityTemplate({
    required this.id,
    required this.label,
    required this.suffix,
    required this.intervals,
    required this.degrees,
    required this.explanation,
  });

  /// Stable identifier used for lookups and tests.
  final String id;

  /// Chinese name of the quality, e.g. "大三和弦".
  final String label;

  /// Symbol appended to the root name, e.g. "m" or "maj7".
  final String suffix;

  /// Semitone offsets from the root, always starting with 0 (the root).
  final List<int> intervals;

  /// Degree labels matching [intervals], e.g. ['1', '♭3', '5'].
  final List<String> degrees;

  /// One-line explanation shown under the result.
  final String explanation;

  /// Pitch classes of this quality relative to a root pitch class.
  Set<int> pitchClassesFrom(int root) => {
    for (final interval in intervals) (root + interval) % 12,
  };
}

/// The chord qualities the identifier can recognise.
const chordQualityTemplates = <ChordQualityTemplate>[
  ChordQualityTemplate(
    id: 'maj',
    label: '大三和弦',
    suffix: '',
    intervals: [0, 4, 7],
    degrees: ['1', '3', '5'],
    explanation: '根音 + 大三度 + 纯五度，是最常见的大三和弦。',
  ),
  ChordQualityTemplate(
    id: 'min',
    label: '小三和弦',
    suffix: 'm',
    intervals: [0, 3, 7],
    degrees: ['1', '♭3', '5'],
    explanation: '把大三和弦的三度音降低一个半音。',
  ),
  ChordQualityTemplate(
    id: 'dim',
    label: '减三和弦',
    suffix: 'dim',
    intervals: [0, 3, 6],
    degrees: ['1', '♭3', '♭5'],
    explanation: '两个小三度叠在一起，声音紧张、不稳定。',
  ),
  ChordQualityTemplate(
    id: 'aug',
    label: '增三和弦',
    suffix: 'aug',
    intervals: [0, 4, 8],
    degrees: ['1', '3', '♯5'],
    explanation: '两个大三度叠在一起，五度音被抬高。',
  ),
  ChordQualityTemplate(
    id: 'sus4',
    label: '挂四和弦',
    suffix: 'sus4',
    intervals: [0, 5, 7],
    degrees: ['1', '4', '5'],
    explanation: '把三度音换成四度音，听感更开阔。',
  ),
  ChordQualityTemplate(
    id: '6',
    label: '六和弦',
    suffix: '6',
    intervals: [0, 4, 7, 9],
    degrees: ['1', '3', '5', '6'],
    explanation: '大三和弦上加入六度音。',
  ),
  ChordQualityTemplate(
    id: 'm7',
    label: '小七和弦',
    suffix: 'm7',
    intervals: [0, 3, 7, 10],
    degrees: ['1', '♭3', '5', '♭7'],
    explanation: '小三和弦上加入小七度。',
  ),
  ChordQualityTemplate(
    id: 'maj7',
    label: '大七和弦',
    suffix: 'maj7',
    intervals: [0, 4, 7, 11],
    degrees: ['1', '3', '5', '7'],
    explanation: '大三和弦上加入大七度，声音明亮。',
  ),
  ChordQualityTemplate(
    id: '7',
    label: '属七和弦',
    suffix: '7',
    intervals: [0, 4, 7, 10],
    degrees: ['1', '3', '5', '♭7'],
    explanation: '大三和弦上加入小七度，需要往下解决。',
  ),
  ChordQualityTemplate(
    id: 'm7b5',
    label: '半减七和弦',
    suffix: 'm7♭5',
    intervals: [0, 3, 6, 10],
    degrees: ['1', '♭3', '♭5', '♭7'],
    explanation: '减三和弦上加入小七度。',
  ),
];

/// A single candidate match produced by the identifier.
class ChordCandidate {
  const ChordCandidate({
    required this.root,
    required this.quality,
    required this.inversion,
    required this.bassPitchClass,
  });

  /// Root pitch class (0–11).
  final int root;

  /// The matched quality template.
  final ChordQualityTemplate quality;

  /// 0 = root position, 1 = first inversion, 2 = second inversion.
  final int inversion;

  /// Pitch class of the lowest sounding note, which decides the inversion.
  final int bassPitchClass;

  /// Chord name such as "Am" or "Cmaj7".
  String get name => '${pitchClassNames[root]}${quality.suffix}';

  /// Human readable name such as "A 小三和弦".
  String get fullName => '${pitchClassNames[root]} ${quality.label}';

  /// Degree of the bass note inside the chord, e.g. '1', '♭3', '5'.
  String get bassDegree {
    final index = quality.intervals.indexOf(
      (bassPitchClass - root) % 12,
    );
    return index < 0 ? '—' : quality.degrees[index];
  }

  /// Inversion name, e.g. '原位' or '第一转位'.
  String get inversionName {
    if (inversion < 0 || inversion >= _inversionNames.length) return '—';
    return _inversionNames[inversion];
  }

  /// Whether the chord is in its root position.
  bool get isRootPosition => inversion == 0;
}

/// Inversion names ordered by inversion index.
const _inversionNames = [
  '原位',
  '第一转位',
  '第二转位',
  '第三转位',
];

/// One sounding string of the marked shape.
class MarkedString {
  const MarkedString({
    required this.stringIndex,
    required this.fret,
    required this.midi,
    required this.pitchClass,
  });

  /// 0 = sixth string, 5 = first string.
  final int stringIndex;

  /// Fret number; 0 means the open string.
  final int fret;

  /// Actual MIDI pitch of the string.
  final int midi;

  /// Pitch class 0–11 of the sounding note.
  final int pitchClass;

  /// Display name of the string, e.g. "6 弦".
  String get stringLabel => '${6 - stringIndex} 弦';

  /// Note name of the sounding pitch, e.g. "A".
  String get noteName => pitchClassNames[pitchClass];
}

/// The full result of identifying a marked shape.
class ChordIdentification {
  const ChordIdentification({
    required this.notes,
    required this.candidates,
    required this.pitchClasses,
  });

  /// Sounding strings, ordered from lowest string to highest.
  final List<MarkedString> notes;

  /// All matching candidates, best first.
  final List<ChordCandidate> candidates;

  /// Distinct pitch classes that sound.
  final Set<int> pitchClasses;

  /// The best candidate, or null when nothing matched.
  ChordCandidate? get best => candidates.isEmpty ? null : candidates.first;

  /// True when the shape has no recognisable chord.
  bool get isEmpty => notes.isEmpty;

  /// True when the notes sound but do not form a known chord.
  bool get unmatched => notes.isNotEmpty && candidates.isEmpty;

  /// True when more than one chord name fits the same notes.
  bool get ambiguous => candidates.length > 1;
}

/// Identifies the chord produced by the given frets.
///
/// [frets] holds one entry per string, index 0 = sixth string. A negative
/// value means the string is muted; 0 means the open string; a positive value
/// is the pressed fret.
ChordIdentification identifyChord(List<int> frets) {
  final notes = <MarkedString>[];
  for (var i = 0; i < frets.length && i < guitarOpenMidi.length; i++) {
    final fret = frets[i];
    if (fret < 0) continue;
    final midi = guitarOpenMidi[i] + fret;
    notes.add(
      MarkedString(
        stringIndex: i,
        fret: fret,
        midi: midi,
        pitchClass: midi % 12,
      ),
    );
  }
  final pitchClasses = {for (final note in notes) note.pitchClass};
  final candidates = _match(pitchClasses, notes);
  return ChordIdentification(
    notes: notes,
    candidates: candidates,
    pitchClasses: pitchClasses,
  );
}

List<ChordCandidate> _match(Set<int> pitchClasses, List<MarkedString> notes) {
  if (notes.length < 2 || pitchClasses.length < 3) return const [];
  final bass = notes.reduce((a, b) => a.midi <= b.midi ? a : b).pitchClass;
  final candidates = <ChordCandidate>[];
  for (final quality in chordQualityTemplates) {
    for (var root = 0; root < 12; root++) {
      final expected = quality.pitchClassesFrom(root);
      if (!_sameSet(expected, pitchClasses)) continue;
      final inversion = _inversionOf(bass, root, quality);
      if (inversion < 0) continue;
      candidates.add(
        ChordCandidate(
          root: root,
          quality: quality,
          inversion: inversion,
          bassPitchClass: bass,
        ),
      );
    }
  }
  if (candidates.isEmpty) return const [];
  candidates.sort((a, b) {
    // Root position reads the way a guitarist names the shape, so it wins
    // before any enharmonic alternative.
    final byPosition = a.inversion.compareTo(b.inversion);
    if (byPosition != 0) return byPosition;
    final byQuality = a.quality.intervals.length.compareTo(
      b.quality.intervals.length,
    );
    if (byQuality != 0) return byQuality;
    final byRoot = a.root.compareTo(b.root);
    if (byRoot != 0) return byRoot;
    return a.quality.id.compareTo(b.quality.id);
  });
  return candidates;
}

bool _sameSet(Set<int> a, Set<int> b) {
  if (a.length != b.length) return false;
  for (final value in a) {
    if (!b.contains(value)) return false;
  }
  return true;
}

/// Returns the inversion index of the bass note, or -1 when the bass note is
/// not part of the chord.
///
/// Triads have three inversions (0–2). Four-note chords such as seventh
/// chords add a third inversion (3) where the seventh is in the bass.
int _inversionOf(int bass, int root, ChordQualityTemplate quality) {
  final interval = (bass - root) % 12;
  final index = quality.intervals.indexOf(interval);
  if (index < 0) return -1;
  final maxInversion = quality.intervals.length >= 4 ? 3 : 2;
  if (index > maxInversion) return -1;
  return index;
}

/// The note name played at a given string and fret.
String noteAt(int stringIndex, int fret) =>
    pitchClassNames[(guitarOpenMidi[stringIndex] + fret) % 12];

/// The pitch class played at a given string and fret.
int pitchClassAt(int stringIndex, int fret) =>
    (guitarOpenMidi[stringIndex] + fret) % 12;

/// Spellings that share the same pitch set as [quality] are listed as
/// alternatives so the user understands why two names both fit.
const chordQualityAliases = <String, String>{
  'dim': '减三和弦与减七和弦（dim7）在音高上部分重合，这里按同一组音识别。',
  'min': '小三和弦的主和弦也可写作 Cm 的省略形式。',
  'maj': '大三和弦的主和弦与六和弦、大七和弦共享根音与三音，音数不同。',
};

/// Degree label of [pitchClass] inside [candidate], or null when the note is
/// not part of the chord.
String? degreeOf(ChordCandidate candidate, int pitchClass) {
  final index = candidate.quality.intervals.indexOf(
    (pitchClass - candidate.root) % 12,
  );
  return index < 0 ? null : candidate.quality.degrees[index];
}
