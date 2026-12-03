import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:guitarbook/features/chords/chord_identifier_panel.dart';

Widget _host() {
  return MaterialApp(
    home: Scaffold(
      body: SingleChildScrollView(
        child: ChordIdentifierPanel(),
      ),
    ),
  );
}

/// Taps the cells of [shape] (index 0 = sixth string, -1 = muted).
Future<void> _tapShape(WidgetTester tester, List<int> shape) async {
  for (var stringIndex = 0; stringIndex < shape.length; stringIndex++) {
    final fret = shape[stringIndex];
    if (fret < 0) continue;
    await tester.tap(find.byKey(ValueKey('fret-$stringIndex-$fret')));
    await tester.pump();
  }
}

void main() {
  testWidgets('初始状态给出引导提示而不是和弦名', (tester) async {
    await tester.pumpWidget(_host());

    expect(find.text('点击指板上的格子标出你按的弦，这里会显示和弦名称。'), findsOneWidget);
    expect(find.byKey(const ValueKey('identifier-result-name')), findsNothing);
  });

  testWidgets('点出开放 Em 按法后显示和弦名', (tester) async {
    await tester.pumpWidget(_host());

    // 开放 Em：六弦 0、五弦 2、四弦 2、三弦 0、二弦 0、一弦 0 → E B E G
    await _tapShape(tester, [0, 2, 2, 0, 0, 0]);
    await tester.pump();

    final name = tester.widget<Text>(
      find.byKey(const ValueKey('identifier-result-name')),
    );
    expect(name.data, '这是 E 小三和弦');

    final symbol = tester.widget<Text>(
      find.byKey(const ValueKey('identifier-result-symbol')),
    );
    expect(symbol.data, 'Em · 小三和弦');
  });

  testWidgets('再点同一格取消标记', (tester) async {
    await tester.pumpWidget(_host());

    await tester.tap(find.byKey(const ValueKey('fret-0-0')));
    await tester.pump();
    expect(find.byKey(const ValueKey('identifier-result-name')), findsNothing);

    await tester.tap(find.byKey(const ValueKey('fret-0-0')));
    await tester.pump();
    expect(find.byKey(const ValueKey('identifier-result-name')), findsNothing);
    expect(
      find.text('点击指板上的格子标出你按的弦，这里会显示和弦名称。'),
      findsOneWidget,
    );
  });

  testWidgets('点同弦其他品会移动标记而不是多出一个', (tester) async {
    await tester.pumpWidget(_host());

    await tester.tap(find.byKey(const ValueKey('fret-0-0')));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('fret-0-3')));
    await tester.pump();

    // 移动后只剩一个音，仍不足以确定和弦
    expect(find.byKey(const ValueKey('identifier-result-name')), findsNothing);
    expect(find.text('这些音还不能确定和弦'), findsOneWidget);
    expect(find.text('按出的音：G'), findsOneWidget);
  });

  testWidgets('音不足时提示实际音名而不是硬凑和弦', (tester) async {
    await tester.pumpWidget(_host());

    await _tapShape(tester, [0, 0, -1, -1, -1, -1]);
    await tester.pump();

    expect(find.text('这些音还不能确定和弦'), findsOneWidget);
    expect(find.text('按出的音：A · E'), findsOneWidget);
    expect(find.byKey(const ValueKey('identifier-result-name')), findsNothing);
  });

  testWidgets('三个音但不成和弦时也不硬凑名字', (tester) async {
    await tester.pumpWidget(_host());

    // 6 弦 3 品 = G，5 弦 0 品 = A，1 弦 1 品 = F → G A F
    await _tapShape(tester, [3, 0, -1, -1, -1, 1]);
    await tester.pump();

    expect(find.text('这些音还不能确定和弦'), findsOneWidget);
    expect(find.byKey(const ValueKey('identifier-result-name')), findsNothing);
  });

  testWidgets('快捷标记会直接填好按法并给出和弦名', (tester) async {
    await tester.pumpWidget(_host());

    await tester.tap(find.widgetWithText(ActionChip, 'Am'));
    await tester.pump();

    final name = tester.widget<Text>(
      find.byKey(const ValueKey('identifier-result-name')),
    );
    expect(name.data, '这是 A 小三和弦');
  });

  testWidgets('清空全部标记会回到引导提示', (tester) async {
    await tester.pumpWidget(_host());

    await tester.tap(find.widgetWithText(ActionChip, 'C'));
    await tester.pump();
    expect(find.byKey(const ValueKey('identifier-result-name')), findsOneWidget);

    await tester.tap(find.widgetWithText(OutlinedButton, '清空全部标记'));
    await tester.pump();
    expect(find.byKey(const ValueKey('identifier-result-name')), findsNothing);
  });

  testWidgets('歧义和弦会列出其他名字', (tester) async {
    await tester.pumpWidget(_host());

    // 5 弦 0 品 = A，4 弦 2 品 = E，3 弦 0 品 = G，2 弦 1 品 = C → Am7 / C6
    await _tapShape(tester, [-1, 0, 2, 0, 1, -1]);
    await tester.pump();

    expect(find.textContaining('这些音也能叫作'), findsOneWidget);
  });

  testWidgets('显示音名开关会隐藏音名但保留标记', (tester) async {
    await tester.pumpWidget(_host());

    await tester.tap(find.widgetWithText(ActionChip, 'Em'));
    await tester.pump();
    expect(find.byKey(const ValueKey('identifier-result-name')), findsOneWidget);

    await tester.tap(find.widgetWithText(FilterChip, '显示音名'));
    await tester.pump();

    expect(find.byKey(const ValueKey('identifier-result-name')), findsOneWidget);
  });

  testWidgets('指板上方是一弦，下方是六弦', (tester) async {
    await tester.pumpWidget(_host());

    final firstString = tester.getRect(find.byKey(const ValueKey('fret-5-0')));
    final sixthString = tester.getRect(find.byKey(const ValueKey('fret-0-0')));

    expect(firstString.top, lessThan(sixthString.top));
    expect(find.text('1  E'), findsOneWidget);
    expect(find.text('6  E'), findsOneWidget);
  });

  testWidgets('窄屏加双倍字号不溢出', (tester) async {
    tester.view.physicalSize = const Size(320, 700);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_host());
    await tester.tap(find.widgetWithText(ActionChip, 'Am'));
    await tester.pump();

    expect(tester.takeException(), isNull);
  });
}
