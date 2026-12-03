@isTest
private class EM_BookingLinksController_Test {

    @TestSetup
    static void setup() {
        OperatingHours oh = new OperatingHours(Name = 'EM Test Operating Hours', TimeZone = 'America/New_York');
        insert oh;

        ServiceTerritory territory = new ServiceTerritory(
            Name = 'EM Test Territory',
            OperatingHoursId = oh.Id,
            IsActive = true
        );
        insert territory;

        Profile standardProfile = [SELECT Id FROM Profile WHERE Name = 'Standard User' LIMIT 1];
        String uniqueSuffix = String.valueOf(DateTime.now().getTime());
        User resourceUser = new User(
            FirstName = 'EM',
            LastName = 'Test Resource',
            Alias = 'emtru' + uniqueSuffix.right(3),
            Email = 'em.test.resource.' + uniqueSuffix + '@example.com.invalid',
            Username = 'em.test.resource.' + uniqueSuffix + '@example.com.invalid',
            TimeZoneSidKey = 'America/New_York',
            LocaleSidKey = 'en_US',
            EmailEncodingKey = 'UTF-8',
            LanguageLocaleKey = 'en_US',
            ProfileId = standardProfile.Id
        );
        insert resourceUser;

        ServiceResource resource = new ServiceResource(
            Name = 'EM Test Recruiter',
            IsActive = true,
            ResourceType = 'A',
            RelatedRecordId = resourceUser.Id
        );
        insert resource;

        WorkTypeGroup topic = new WorkTypeGroup(Name = 'EM Test Topic');
        insert topic;

        AppointmentInvitation locationInvite = new AppointmentInvitation(
            ServiceTerritoryId = territory.Id,
            AppointmentTopicId = topic.Id,
            IsActive = true,
            AppointmentType = 'Phone',
            InvitationUrl = 'https://example.com/book?invitationKey=location-key',
            UrlExpiryDate = Date.today().addDays(30),
            BookingStartDate = Date.today(),
            BookingEndDate = Date.today().addDays(30)
        );
        insert locationInvite;

        AppointmentInvitation recruiterInvite = new AppointmentInvitation(
            ServiceTerritoryId = territory.Id,
            AppointmentTopicId = topic.Id,
            IsActive = true,
            AppointmentType = 'Phone',
            InvitationUrl = 'https://example.com/book?invitationKey=recruiter-key',
            UrlExpiryDate = Date.today().addDays(30),
            BookingStartDate = Date.today(),
            BookingEndDate = Date.today().addDays(30)
        );
        insert recruiterInvite;

        insert new AppointmentInvitee(
            AppointmentInvitationId = recruiterInvite.Id,
            ParticipantServiceResourceId = resource.Id,
            IsRequiredResource = true,
            IsPrimaryResource = true
        );

        AppointmentInvitation expiredInvite = new AppointmentInvitation(
            ServiceTerritoryId = territory.Id,
            AppointmentTopicId = topic.Id,
            IsActive = true,
            AppointmentType = 'Phone',
            InvitationUrl = 'https://example.com/book?invitationKey=expired-key',
            UrlExpiryDate = Date.today().addDays(-1),
            BookingStartDate = Date.today().addDays(-30),
            BookingEndDate = Date.today().addDays(-1)
        );
        insert expiredInvite;

        AppointmentInvitation inactiveInvite = new AppointmentInvitation(
            ServiceTerritoryId = territory.Id,
            AppointmentTopicId = topic.Id,
            IsActive = false,
            AppointmentType = 'Phone',
            InvitationUrl = 'https://example.com/book?invitationKey=inactive-key',
            UrlExpiryDate = Date.today().addDays(30),
            BookingStartDate = Date.today(),
            BookingEndDate = Date.today().addDays(30)
        );
        insert inactiveInvite;

        AppointmentInvitation noExpiryInvite = new AppointmentInvitation(
            ServiceTerritoryId = territory.Id,
            AppointmentTopicId = topic.Id,
            IsActive = true,
            AppointmentType = 'Phone',
            InvitationUrl = 'https://example.com/book?invitationKey=no-expiry-key',
            UrlExpiryDate = null,
            BookingStartDate = Date.today(),
            BookingEndDate = null
        );
        insert noExpiryInvite;

        AppointmentInvitation pastEndDateInvite = new AppointmentInvitation(
            ServiceTerritoryId = territory.Id,
            AppointmentTopicId = topic.Id,
            IsActive = true,
            AppointmentType = 'Phone',
            InvitationUrl = 'https://example.com/book?invitationKey=past-end-key',
            UrlExpiryDate = null,
            BookingStartDate = Date.today().addDays(-60),
            BookingEndDate = Date.today().addDays(-1)
        );
        insert pastEndDateInvite;
    }

    @isTest
    static void returnsOnlyActiveUnexpiredInvitations() {
        Test.startTest();
        List<EM_BookingLinksController.BookingLink> links = EM_BookingLinksController.getBookingLinks();
        Test.stopTest();

        System.assertEquals(3, links.size(), 'Expired, inactive, and past-end-date invitations must be excluded; null end/expiry dates must be included.');
    }

    @isTest
    static void treatsNullBookingEndDateAndNullUrlExpiryDateAsNotExpired() {
        Test.startTest();
        List<EM_BookingLinksController.BookingLink> links = EM_BookingLinksController.getBookingLinks();
        Test.stopTest();

        Boolean foundNoExpiryLink = false;
        Boolean foundPastEndDateLink = false;
        for (EM_BookingLinksController.BookingLink link : links) {
            if (link.invitationUrl == 'https://example.com/book?invitationKey=no-expiry-key') {
                foundNoExpiryLink = true;
                System.assertEquals(null, link.bookingEndDate, 'Null BookingEndDate should be preserved on the link.');
                System.assertEquals(null, link.urlExpiryDate, 'Null UrlExpiryDate should be preserved on the link.');
            }
            if (link.invitationUrl == 'https://example.com/book?invitationKey=past-end-key') {
                foundPastEndDateLink = true;
            }
        }
        System.assert(foundNoExpiryLink, 'Invitation with null BookingEndDate and null UrlExpiryDate must be treated as active, not expired.');
        System.assert(!foundPastEndDateLink, 'Invitation with a past BookingEndDate must still be excluded even when UrlExpiryDate is null.');
    }

    @isTest
    static void separatesLocationAndRecruiterLinksByInvitee() {
        Test.startTest();
        List<EM_BookingLinksController.BookingLink> links = EM_BookingLinksController.getBookingLinks();
        Test.stopTest();

        Integer locationCount = 0;
        Integer recruiterCount = 0;
        for (EM_BookingLinksController.BookingLink link : links) {
            if (String.isBlank(link.recruiterName)) {
                locationCount++;
            } else {
                recruiterCount++;
                System.assertEquals('EM Test Recruiter', link.recruiterName, 'Recruiter name should come from the required invitee.');
            }
            System.assertEquals('EM Test Territory', link.serviceTerritoryName, 'Territory name should always be populated.');
        }
        System.assertEquals(2, locationCount, 'Location (no-invitee) and no-expiry (no-invitee) links expected.');
        System.assertEquals(1, recruiterCount, 'Exactly one recruiter (with-invitee) link expected.');
    }
}