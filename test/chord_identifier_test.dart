import 'package:flutter_test/flutter_test.dart';
import 'package:guitarbook/features/chords/chord_identifier.dart';
import 'package:guitarbook/features/chords/chord_lesson.dart';

void main() {
  group('指板音高计算', () {
    test('空弦音名按标准六弦调弦排列', () {
      expect(noteAt(0, 0), 'E');
      expect(noteAt(1, 0), 'A');
      expect(noteAt(2, 0), 'D');
      expect(noteAt(3, 0), 'G');
      expect(noteAt(4, 0), 'B');
      expect(noteAt(5, 0), 'E');
    });

    test('按品位后的音名正确', () {
      expect(noteAt(5, 1), 'F');
      expect(noteAt(5, 3), 'G');
      expect(noteAt(4, 1), 'C');
      expect(noteAt(3, 2), 'A');
      expect(noteAt(0, 3), 'G');
      expect(noteAt(0, 5), 'A');
      expect(noteAt(0, 12), 'E');
      expect(noteAt(0, 15), 'G');
      expect(noteAt(0, 17), 'A');
    });

    test('音级与音名一致', () {
      expect(pitchClassAt(0, 0), 4);
      expect(pitchClassAt(0, 5), 9);
      expect(pitchClassAt(3, 2), 9);
      expect(pitchClassAt(4, 1), 0);
    });
  });

  group('和弦识别 · 开放和弦', () {
    test('Em 开放和弦识别为 E 小三和弦', () {
      final result = identifyChord(beginnerChords['Em']!.frets);
      expect(result.best, isNotNull);
      expect(result.best!.name, 'Em');
      expect(result.best!.quality.label, '小三和弦');
      expect(result.best!.inversion, 0);
      expect(result.notes.length, 6);
    });

    test('Am 开放和弦识别为 A 小三和弦', () {
      expect(identifyChord(beginnerChords['Am']!.frets).best!.name, 'Am');
    });

    test('C 开放和弦识别为 C 大三和弦', () {
      final result = identifyChord(beginnerChords['C']!.frets);
      expect(result.best!.name, 'C');
      expect(result.best!.quality.label, '大三和弦');
    });

    test('G 开放和弦识别为 G 大三和弦', () {
      expect(identifyChord(beginnerChords['G']!.frets).best!.name, 'G');
    });

    test('D 开放和弦识别为 D 大三和弦', () {
      expect(identifyChord(beginnerChords['D']!.frets).best!.name, 'D');
    });

    test('E 开放和弦识别为 E 大三和弦', () {
      expect(identifyChord(beginnerChords['E']!.frets).best!.name, 'E');
    });

    test('开放和弦不会误报为歧义', () {
      expect(identifyChord(beginnerChords['Am']!.frets).ambiguous, isFalse);
    });
  });

  group('和弦识别 · 根音与性质', () {
    test('三音和弦识别出根音和性质', () {
      // 3 弦 2 品 = A，2 弦 1 品 = C，1 弦 0 品 = E → A 小三和弦原位
      final result = identifyChord([-1, -1, -1, 2, 1, 0]);
      expect(result.best!.name, 'Am');
      expect(result.best!.quality.label, '小三和弦');
      expect(result.best!.inversion, 0);
    });

    test('识别增三和弦', () {
      // 3 弦 2 品 = A，2 弦 2 品 = C♯，1 弦 1 品 = F(=E♯) → A 增三和弦
      final result = identifyChord([-1, -1, -1, 2, 2, 1]);
      expect(result.best!.name, 'Aaug');
      expect(result.best!.quality.label, '增三和弦');
    });

    test('增三和弦不会被误认成大三和弦', () {
      // 3 弦 2 品 = A，2 弦 1 品 = C，1 弦 1 品 = F → 只有 F 大三和弦成立
      final result = identifyChord([-1, -1, -1, 2, 1, 1]);
      expect(result.best!.name, 'F');
      expect(result.candidates.map((c) => c.name), isNot(contains('Aaug')));
    });

    test('识别减三和弦', () {
      // 3 弦 1 品 = A♭，2 弦 0 品 = B，1 弦 1 品 = F → F 减三和弦
      final result = identifyChord([-1, -1, -1, 1, 0, 1]);
      expect(result.best!.name, 'Fdim');
      expect(result.best!.quality.label, '减三和弦');
    });

    test('识别挂四和弦', () {
      // 3 弦 0 品 = G，2 弦 1 品 = C，1 弦 1 品 = F → C 挂四和弦
      final result = identifyChord([-1, -1, -1, 0, 1, 1]);
      expect(result.best!.name, 'Csus4');
      expect(result.best!.quality.label, '挂四和弦');
    });
  });

  group('和弦识别 · 转位', () {
    test('第一转位按最低音判定', () {
      // 4 弦 2 品 = E，3 弦 0 品 = G，2 弦 1 品 = C → C 大三和弦第一转位
      final result = identifyChord([-1, -1, 2, 0, 1, -1]);
      expect(result.best!.name, 'C');
      expect(result.best!.inversion, 1);
      expect(result.best!.bassDegree, '3');
    });

    test('第二转位按最低音判定', () {
      // 3 弦 0 品 = G，2 弦 1 品 = C，1 弦 0 品 = E → C 大三和弦第二转位
      final result = identifyChord([-1, -1, -1, 0, 1, 0]);
      expect(result.best!.name, 'C');
      expect(result.best!.inversion, 2);
      expect(result.best!.bassDegree, '5');
    });

    test('原位，最低音是根音', () {
      // 3 弦 5 品 = C，2 弦 5 品 = E，1 弦 3 品 = G → C 大三和弦原位
      final result = identifyChord([-1, -1, -1, 5, 5, 3]);
      expect(result.best!.name, 'C');
      expect(result.best!.inversion, 0);
      expect(result.best!.bassDegree, '1');
    });

    test('三和弦转位名称可读', () {
      expect(identifyChord([-1, -1, 2, 0, 1, -1]).best!.inversionName, '第一转位');
      expect(identifyChord([-1, -1, -1, 0, 1, 0]).best!.inversionName, '第二转位');
    });
  });

  group('和弦识别 · 七和弦与六和弦', () {
    test('识别大七和弦 Cmaj7', () {
      // 5 弦 3 品 = C，4 弦 2 品 = E，2 弦 0 品 = B，1 弦 3 品 = G
      final result = identifyChord([-1, 3, 2, -1, 0, 3]);
      expect(result.best!.name, 'Cmaj7');
      expect(result.best!.quality.label, '大七和弦');
    });

    test('识别属七和弦 C7', () {
      // 5 弦 3 品 = C，4 弦 2 品 = E，3 弦 3 品 = B♭，1 弦 3 品 = G
      final result = identifyChord([-1, 3, 2, 3, -1, 3]);
      expect(result.best!.name, 'C7');
      expect(result.best!.quality.label, '属七和弦');
    });

    test('识别小七和弦 Cm7', () {
      // 5 弦 3 品 = C，4 弦 1 品 = E♭，3 弦 3 品 = B♭，1 弦 3 品 = G
      final result = identifyChord([-1, 3, 1, 3, -1, 3]);
      expect(result.best!.name, 'Cm7');
      expect(result.best!.quality.label, '小七和弦');
    });

    test('识别六和弦 C6', () {
      // 5 弦 3 品 = C，4 弦 2 品 = E，3 弦 0 品 = G，1 弦 5 品 = A
      final result = identifyChord([-1, 3, 2, 0, -1, 5]);
      expect(result.best!.name, 'C6');
      expect(result.best!.quality.id, '6');
    });

    test('识别半减七和弦 Gm7♭5', () {
      // 4 弦 5 品 = G，3 弦 3 品 = B♭，2 弦 2 品 = C♯(=D♭)，1 弦 1 品 = F
      final result = identifyChord([-1, -1, 5, 3, 2, 1]);
      expect(result.best!.name, 'Gm7♭5');
      expect(result.best!.quality.label, '半减七和弦');
    });

    test('七和弦可以出现第三转位', () {
      // 4 弦 3 品 = F，3 弦 3 品 = B♭，2 弦 2 品 = C♯(=D♭)，1 弦 3 品 = G
      // 最低音 F 是七度音 → 第三转位
      final result = identifyChord([-1, -1, 3, 3, 2, 3]);
      expect(result.best!.name, 'Gm7♭5');
      expect(result.best!.inversion, 3);
      expect(result.best!.inversionName, '第三转位');
      expect(result.best!.bassDegree, '♭7');
    });

    test('同名不同位置时按最低音命名并列出其他名字', () {
      // 4 弦 1 品 = E♭，3 弦 3 品 = B♭，2 弦 1 品 = C，1 弦 3 品 = G
      // 同一组音最低音是 E♭ → 读作 E♭6 原位，Cm7 是它的第一转位
      final result = identifyChord([-1, -1, 1, 3, 1, 3]);
      expect(result.best!.name, 'E♭6');
      expect(result.best!.inversion, 0);
      final names = result.candidates.map((c) => c.name).toSet();
      expect(names, contains('Cm7'));
      expect(result.ambiguous, isTrue);
    });
  });

  group('无法识别的情况', () {
    test('没有标记任何弦时结果为空', () {
      final result = identifyChord([-1, -1, -1, -1, -1, -1]);
      expect(result.isEmpty, isTrue);
      expect(result.unmatched, isFalse);
      expect(result.best, isNull);
    });

    test('只标记一根弦时不硬凑和弦', () {
      final result = identifyChord([-1, -1, -1, -1, -1, 0]);
      expect(result.notes.length, 1);
      expect(result.unmatched, isTrue);
      expect(result.best, isNull);
    });

    test('两个音不构成和弦', () {
      final result = identifyChord([-1, -1, -1, 0, -1, 0]);
      expect(result.unmatched, isTrue);
    });

    test('四个互不相同的音不被当作三和弦', () {
      // 5 弦 3 品 = C，4 弦 2 品 = E，3 弦 0 品 = G，1 弦 1 品 = F → C E F G
      final result = identifyChord([-1, 3, 2, 0, -1, 1]);
      expect(result.unmatched, isTrue);
      expect(result.pitchClasses.length, 4);
    });

    test('无法识别时仍列出实际音名', () {
      final result = identifyChord([-1, -1, -1, 0, -1, 0]);
      expect(result.notes.map((n) => n.noteName).toSet(), {'G', 'E'});
    });
  });

  group('角色解读', () {
    test('每根弦给出音名和弦内角色', () {
      final result = identifyChord(beginnerChords['Am']!.frets);
      final candidate = result.best!;
      expect(degreeOf(candidate, 9), '1'); // A 根音
      expect(degreeOf(candidate, 0), '♭3'); // C 三度
      expect(degreeOf(candidate, 4), '5'); // E 五度
      expect(degreeOf(candidate, 7), isNull); // G 不在和弦内
    });

    test('和弦外的音没有角色', () {
      final result = identifyChord([-1, 3, 2, 0, -1, 1]);
      expect(result.best, isNull);
    });
  });

  group('候选排序与歧义', () {
    test('同音集合的不同名称都会被列出', () {
      // 4 弦 2 品 = E，3 弦 2 品 = A，2 弦 1 品 = C，1 弦 3 品 = G → {C,E,G,A}
      final shape = [-1, -1, 2, 2, 1, 3];
      final result = identifyChord(shape);
      expect(result.ambiguous, isTrue);
      final names = result.candidates.map((c) => c.name).toSet();
      expect(names, contains('Am7'));
      expect(names, contains('C6'));
    });

    test('音数较少的和弦排在前面', () {
      final shape = [-1, -1, 2, 2, 1, 3];
      final result = identifyChord(shape);
      final lengths = result.candidates
          .map((c) => c.quality.intervals.length)
          .toList();
      for (var i = 1; i < lengths.length; i++) {
        expect(lengths[i], greaterThanOrEqualTo(lengths[i - 1]));
      }
    });

    test('唯一匹配时不标记为歧义', () {
      final result = identifyChord(beginnerChords['Em']!.frets);
      expect(result.ambiguous, isFalse);
      expect(result.candidates.length, 1);
    });
  });

  group('和弦模板数据', () {
    test('每种模板都以根音开头且音程递增', () {
      for (final quality in chordQualityTemplates) {
        expect(quality.intervals.first, 0);
        expect(quality.degrees.length, quality.intervals.length);
        for (var i = 1; i < quality.intervals.length; i++) {
          expect(
            quality.intervals[i],
            greaterThan(quality.intervals[i - 1]),
          );
        }
      }
    });

    test('模板 id 互不相同', () {
      final ids = chordQualityTemplates.map((q) => q.id).toSet();
      expect(ids.length, chordQualityTemplates.length);
    });

    test('十种性质齐全', () {
      expect(chordQualityTemplates.length, 10);
      expect(
        chordQualityTemplates.map((q) => q.id).toSet(),
        containsAll(<String>[
          'maj',
          'min',
          'dim',
          'aug',
          'sus4',
          '6',
          'm7',
          'maj7',
          '7',
          'm7b5',
        ]),
      );
    });

    test('模板音程集合互不相同', () {
      final sets = chordQualityTemplates
          .map((q) => q.intervals.toSet())
          .map((s) => s.join(','))
          .toSet();
      expect(sets.length, chordQualityTemplates.length);
    });
  });
}
