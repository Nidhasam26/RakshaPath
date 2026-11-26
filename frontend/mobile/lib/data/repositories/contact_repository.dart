import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/config.dart';
import '../../models/contact.dart';
import '../mock_data.dart';
import '../services/api_client.dart';

/// Abstract trusted contacts repository interface.
/// Covers PRD: D8 (Save 1 to 5 trusted contacts)
abstract class ContactRepository {
  Future<List<Contact>> getContacts(String userId);
  Future<Contact> addContact(String userId, Contact contact);
  Future<void> deleteContact(String userId, String contactId);
}

/// Real API repository for emergency contacts calling FastAPI backend.
class ApiContactRepository implements ContactRepository {
  final ApiClient _apiClient;

  ApiContactRepository({ApiClient? apiClient})
      : _apiClient = apiClient ?? ApiClient();

  @override
  Future<List<Contact>> getContacts(String userId) async {
    final res = await _apiClient.get('/contacts');
    if (res is List) {
      return res.map((item) {
        final m = item as Map<String, dynamic>;
        return Contact(
          id: m['id']?.toString() ?? '',
          userId: userId,
          name: m['name']?.toString() ?? '',
          phone: m['phone']?.toString() ?? '',
          type: (m['relationship']?.toString().toLowerCase() == 'police')
              ? 'police'
              : 'family',
        );
      }).toList();
    }
    return [];
  }

  @override
  Future<Contact> addContact(String userId, Contact contact) async {
    final res = await _apiClient.post(
      '/contacts',
      body: {
        'name': contact.name.trim(),
        'phone': contact.phone.trim(),
        'relationship': contact.type,
        'is_primary': false,
      },
    );
    if (res is Map) {
      return Contact(
        id: res['id']?.toString() ?? contact.id,
        userId: userId,
        name: res['name']?.toString() ?? contact.name,
        phone: res['phone']?.toString() ?? contact.phone,
        type: contact.type,
      );
    }
    return contact;
  }

  @override
  Future<void> deleteContact(String userId, String contactId) async {
    await _apiClient.delete('/contacts/$contactId');
  }
}

/// Concrete mock repository for emergency contacts.
class MockContactRepository implements ContactRepository {
  final List<Contact> _contacts;

  MockContactRepository({List<Contact>? initialContacts})
      : _contacts = initialContacts != null
            ? List.from(initialContacts)
            : List.from(MockData.sampleContacts);

  @override
  Future<List<Contact>> getContacts(String userId) async {
    return List.unmodifiable(_contacts);
  }

  @override
  Future<Contact> addContact(String userId, Contact contact) async {
    _contacts.add(contact);
    return contact;
  }

  @override
  Future<void> deleteContact(String userId, String contactId) async {
    _contacts.removeWhere((c) => c.id == contactId);
  }
}

final contactRepositoryProvider = Provider<ContactRepository>((ref) {
  if (AppConfig.useMock) {
    return MockContactRepository();
  }
  return ApiContactRepository();
});
