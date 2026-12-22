import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final networkStatusProvider = Provider<NetworkStatus>((_) => NetworkStatus());

enum NetworkKind { wifi, mobile, none }

/// Whether automatic media downloads can use Wi-Fi.
class NetworkStatus {
  NetworkStatus({Connectivity? connectivity})
      : _connectivity = connectivity ?? Connectivity();

  final Connectivity _connectivity;

  Future<NetworkKind> current() async =>
      _kind(await _connectivity.checkConnectivity());

  Stream<NetworkKind> get changes =>
      _connectivity.onConnectivityChanged.map(_kind).distinct();

  static NetworkKind _kind(List<ConnectivityResult> results) {
    if (results.contains(ConnectivityResult.wifi)) return NetworkKind.wifi;
    if (results.any((result) => result != ConnectivityResult.none)) {
      return NetworkKind.mobile;
    }
    return NetworkKind.none;
  }
}
