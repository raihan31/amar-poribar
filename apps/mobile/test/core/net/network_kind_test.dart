import 'package:amar_poribar/core/net/network_kind.dart';
import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeConnectivity implements Connectivity {
  _FakeConnectivity(this.current, this.events);

  final List<ConnectivityResult> current;
  final List<List<ConnectivityResult>> events;

  @override
  Future<List<ConnectivityResult>> checkConnectivity() async => current;

  @override
  Stream<List<ConnectivityResult>> get onConnectivityChanged =>
      Stream.fromIterable(events);
}

void main() {
  test('prefers Wi-Fi when data and Wi-Fi are both available', () async {
    final network = NetworkStatus(
      connectivity: _FakeConnectivity(
        [ConnectivityResult.mobile, ConnectivityResult.wifi],
        [],
      ),
    );

    expect(await network.current(), NetworkKind.wifi);
  });

  test('changes distinguish offline, non-Wi-Fi, and Wi-Fi', () async {
    final network = NetworkStatus(
      connectivity: _FakeConnectivity([], [
        [ConnectivityResult.none],
        [ConnectivityResult.mobile],
        [ConnectivityResult.ethernet],
        [ConnectivityResult.wifi],
        [],
      ]),
    );

    await expectLater(
      network.changes,
      emitsInOrder([
        NetworkKind.none,
        NetworkKind.mobile,
        NetworkKind.wifi,
        NetworkKind.none,
        emitsDone,
      ]),
    );
  });
}
