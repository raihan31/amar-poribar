import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../data/api/api_providers.dart';
import '../../family/state/active_family.dart';
import '../data/ask_repository.dart';

final askRepositoryProvider = Provider<AskRepository>(
  (ref) => ApiAskRepository(
    ref.watch(aiApiProvider),
    () => ref.read(activeFamilyProvider)?.id,
  ),
);

/// One line of the thread: my question or the answer.
class AskTurn {
  const AskTurn.question(this.text)
      : answer = null,
        mine = true;
  const AskTurn.reply(AskAnswer a)
      : text = '',
        answer = a,
        mine = false;

  final String text;
  final AskAnswer? answer;
  final bool mine;
}

class AskState {
  const AskState({this.turns = const [], this.busy = false, this.error});

  final List<AskTurn> turns;
  final bool busy;

  /// The failure of the last question, shown instead of an answer.
  final Object? error;

  AskState copyWith({List<AskTurn>? turns, bool? busy, Object? error}) =>
      AskState(
        turns: turns ?? this.turns,
        busy: busy ?? this.busy,
        error: error,
      );
}

class AskController extends AutoDisposeNotifier<AskState> {
  @override
  AskState build() => const AskState();

  /// The newest answer, or null.
  AskAnswer? get latest => state.turns.reversed
      .map((t) => t.answer)
      .whereType<AskAnswer>()
      .firstOrNull;

  Future<void> ask(String question) async {
    final q = question.trim();
    if (q.isEmpty || state.busy) return;
    state = AskState(turns: [...state.turns, AskTurn.question(q)], busy: true);
    try {
      final a = await ref.read(askRepositoryProvider).ask(q);
      state = AskState(turns: [...state.turns, AskTurn.reply(a)]);
    } catch (e) {
      state = AskState(turns: state.turns, error: e);
    }
  }
}

final askControllerProvider =
    NotifierProvider.autoDispose<AskController, AskState>(AskController.new);
