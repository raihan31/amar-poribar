/// Something that fetches, by cursor, what was missed while the socket was down.
///
/// Implemented by the chat, inbox and shopping repositories. `RealtimeClient` calls every
/// registered one after each successful (re)connect.
abstract interface class CatchUp {
  Future<void> catchUp();
}

/// A [CatchUp] from a function, for repositories that already have a refresh method.
class CatchUpFn implements CatchUp {
  const CatchUpFn(this._run);
  final Future<void> Function() _run;

  @override
  Future<void> catchUp() => _run();
}
