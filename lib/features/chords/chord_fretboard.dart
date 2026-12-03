import 'package:flutter/material.dart';

import 'chord_identifier.dart';

/// Interactive guitar fretboard that lets the user mark pressed frets.
///
/// The top row is the first (high E) string and the bottom row is the sixth
/// (low E) string, matching the TAB convention used elsewhere in the app.
/// Tapping a cell marks that string at that fret; tapping it again clears
/// the string, and tapping another fret moves the mark.
class ChordFretboard extends StatelessWidget {
  const ChordFretboard({
    super.key,
    required this.frets,
    required this.onFretTapped,
    required this.showNoteNames,
    this.maxFret = 15,
  });

  /// One entry per string, index 0 = sixth string. Negative means muted.
  final List<int> frets;

  /// Called with the string index and the tapped fret.
  final void Function(int stringIndex, int fret) onFretTapped;

  /// When true every cell shows the note name at that position.
  final bool showNoteNames;

  /// Highest fret shown on the board.
  final int maxFret;

  static const double _cellWidth = 62;
  static const double _labelWidth = 60;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final scale = MediaQuery.textScalerOf(context).scale(1);
    final cellHeight = 46.0 * scale;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          label: '模拟吉他指板，一弦在上，六弦在下，点击格子标出按的品',
          child: ExcludeSemantics(
            child: SingleChildScrollView(
              key: const ValueKey('fretboard-scroll'),
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.only(bottom: 12),
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: colors.surfaceContainerLow,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  child: Column(
                    children: [
                      Row(
                        children: [
                          const SizedBox(width: _labelWidth),
                          for (var fret = 0; fret <= maxFret; fret++)
                            SizedBox(
                              width: _cellWidth,
                              child: Center(
                                child: Text(
                                  fret == 0 ? '空弦' : '$fret',
                                  style: theme.textTheme.labelSmall,
                                ),
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      for (var string = 5; string >= 0; string--)
                        Row(
                          children: [
                            SizedBox(
                              width: _labelWidth,
                              child: Center(
                                child: Text(
                                  '${6 - string}  ${['E', 'A', 'D', 'G', 'B', 'E'][string]}',
                                  style: theme.textTheme.labelSmall,
                                ),
                              ),
                            ),
                            for (var fret = 0; fret <= maxFret; fret++)
                              _FretCell(
                                key: ValueKey('fret-$string-$fret'),
                                stringIndex: string,
                                fret: fret,
                                marked: frets[string] == fret,
                                showNoteName: showNoteNames,
                                cellHeight: cellHeight,
                                onTap: () => onFretTapped(string, fret),
                              ),
                          ],
                        ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          const SizedBox(width: _labelWidth),
                          for (var fret = 0; fret <= maxFret; fret++)
                            SizedBox(
                              width: _cellWidth,
                              child: Center(
                                child: Text(
                                  [3, 5, 7, 9, 12, 15].contains(fret)
                                      ? '●'
                                      : '',
                                  style: TextStyle(
                                    color: colors.outline,
                                    fontSize: 10,
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _FretCell extends StatelessWidget {
  const _FretCell({
    super.key,
    required this.stringIndex,
    required this.fret,
    required this.marked,
    required this.showNoteName,
    required this.cellHeight,
    required this.onTap,
  });

  final int stringIndex;
  final int fret;
  final bool marked;
  final bool showNoteName;
  final double cellHeight;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final note = noteAt(stringIndex, fret);
    final background = marked ? colors.primary : Colors.transparent;
    final foreground = marked
        ? colors.onPrimary
        : showNoteName
        ? colors.onSurfaceVariant
        : Colors.transparent;
    return Semantics(
      label: '${6 - stringIndex}弦 $fret品 $note${marked ? ' 已标记' : ''}',
      button: true,
      child: ExcludeSemantics(
        child: InkWell(
          onTap: onTap,
          child: SizedBox(
            width: ChordFretboard._cellWidth,
            height: cellHeight,
            child: Stack(
              alignment: Alignment.center,
              children: [
                Positioned(
                  left: 0,
                  right: 0,
                  child: Container(
                    height: 1 + (5 - stringIndex) * .3,
                    color: colors.outline,
                  ),
                ),
                Positioned(
                  top: 0,
                  bottom: 0,
                  right: 0,
                  child: Container(
                    width: fret == 0 ? 5 : 1.5,
                    color: fret == 0
                        ? colors.onSurface
                        : colors.outlineVariant,
                  ),
                ),
                if (marked || showNoteName)
                  Container(
                    constraints: const BoxConstraints(
                      minWidth: 30,
                      minHeight: 28,
                    ),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 4,
                      vertical: 3,
                    ),
                    decoration: BoxDecoration(
                      color: background,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(
                        color: marked
                            ? colors.primary
                            : colors.outlineVariant,
                        width: marked ? 2 : 1,
                      ),
                    ),
                    child: Text(
                      marked ? '$fret' : note,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: marked
                            ? FontWeight.w700
                            : FontWeight.w500,
                        color: foreground,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
