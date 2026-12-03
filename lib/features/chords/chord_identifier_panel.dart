import 'package:flutter/material.dart';

import 'chord_fretboard.dart';
import 'chord_identifier.dart';
import 'chord_lesson.dart';

/// Panel that lets the user mark a guitar shape and read the chord name.
///
/// The panel owns its own state: [frets] holds the marked fret per string
/// (index 0 = sixth string, -1 = muted).
class ChordIdentifierPanel extends StatefulWidget {
  const ChordIdentifierPanel({super.key});

  @override
  State<ChordIdentifierPanel> createState() => _ChordIdentifierPanelState();
}

class _ChordIdentifierPanelState extends State<ChordIdentifierPanel> {
  final List<int> _frets = [-1, -1, -1, -1, -1, -1];
  bool _showNoteNames = true;

  void _tap(int stringIndex, int fret) {
    setState(() {
      _frets[stringIndex] = _frets[stringIndex] == fret ? -1 : fret;
    });
  }

  void _clear() {
    setState(() {
      for (var i = 0; i < _frets.length; i++) {
        _frets[i] = -1;
      }
    });
  }

  void _applyShape(List<int> shape) {
    setState(() {
      for (var i = 0; i < _frets.length; i++) {
        _frets[i] = shape[i];
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final result = identifyChord(_frets);
    final best = result.best;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('指板识别', style: theme.textTheme.headlineMedium),
        const Text(
          '在指板上点出你按了哪根弦、哪一品，下面会立刻算出这是什么和弦。点同一格取消，点同一根弦的其他品会移动标记。',
        ),
        const SizedBox(height: 16),
        ChordFretboard(
          frets: _frets,
          onFretTapped: _tap,
          showNoteNames: _showNoteNames,
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 12,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            OutlinedButton.icon(
              onPressed: _clear,
              icon: const Icon(Icons.clear_all, size: 18),
              label: const Text('清空全部标记'),
            ),
            FilterChip(
              label: const Text('显示音名'),
              selected: _showNoteNames,
              onSelected: (value) =>
                  setState(() => _showNoteNames = value),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Text('常用和弦快捷标记', style: theme.textTheme.titleMedium),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final entry in beginnerChords.entries)
              ActionChip(
                label: Text(entry.key),
                onPressed: () => _applyShape(entry.value.frets),
              ),
          ],
        ),
        const SizedBox(height: 20),
        _ResultCard(result: result, best: best),
        const SizedBox(height: 12),
        const Text(
          '识别只按音高名称判断，不判断手指编号或指法难度；标记留在本页，退出后清除，无需麦克风或联网。',
        ),
      ],
    );
  }
}

class _ResultCard extends StatelessWidget {
  const _ResultCard({required this.result, required this.best});

  final ChordIdentification result;
  final ChordCandidate? best;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    if (result.isEmpty) {
      return Card.filled(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              Icon(Icons.touch_app, color: colors.primary),
              const SizedBox(width: 12),
              const Expanded(
                child: Text('点击指板上的格子标出你按的弦，这里会显示和弦名称。'),
              ),
            ],
          ),
        ),
      );
    }
    if (best == null) {
      final notes = result.notes.map((n) => n.noteName).toSet().toList()..sort();
      return Card.filled(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                '这些音还不能确定和弦',
                style: theme.textTheme.titleLarge,
              ),
              const SizedBox(height: 8),
              Text('按出的音：${notes.join(' · ')}'),
              const SizedBox(height: 8),
              const Text(
                '至少需要三个音，而且这些音要能叠成三和弦或七和弦。检查一下是不是某根弦按错了品，或者某根该弹的弦没有标记。',
              ),
            ],
          ),
        ),
      );
    }
    final candidate = best!;
    final degrees = <String>[];
    for (final note in result.notes) {
      final degree = degreeOf(candidate, note.pitchClass);
      degrees.add('${note.stringLabel}：${note.noteName} · ${degree ?? '和弦外音'}');
    }
    final formula = candidate.quality.degrees.join(' · ');
    final extras = candidate.quality.intervals
        .map((i) => pitchClassNames[(candidate.root + i) % 12])
        .toList();
    return Card.filled(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              '这是 ${candidate.fullName}',
              key: const ValueKey('identifier-result-name'),
              style: theme.textTheme.headlineMedium,
            ),
            const SizedBox(height: 4),
            Text(
              '${candidate.name} · ${candidate.quality.label}',
              key: const ValueKey('identifier-result-symbol'),
              style: theme.textTheme.titleLarge?.copyWith(color: colors.primary),
            ),
            const SizedBox(height: 12),
            Text('构成音：${extras.join(' · ')}（$formula）'),
            Text(
              '转位：${candidate.inversionName}（最低音是 ${pitchClassNames[candidate.bassPitchClass]} · ${candidate.bassDegree}）',
            ),
            const SizedBox(height: 8),
            Text(candidate.quality.explanation),
            const SizedBox(height: 12),
            for (final line in degrees) Text(line),
            if (result.ambiguous) ...[
              const SizedBox(height: 12),
              Text(
                '这些音也能叫作：${result.candidates.skip(1).map((c) => c.name).join(' · ')}',
                style: theme.textTheme.bodyMedium,
              ),
            ],
          ],
        ),
      ),
    );
  }
}
