public with sharing class EM_BookingLinksController {

    public class BookingLink {
        @AuraEnabled public Id invitationId;
        @AuraEnabled public String invitationKey;
        @AuraEnabled public String invitationUrl;
        @AuraEnabled public String serviceTerritoryName;
        @AuraEnabled public String recruiterName;
        @AuraEnabled public String appointmentType;
        @AuraEnabled public Date bookingStartDate;
        @AuraEnabled public Date bookingEndDate;
        @AuraEnabled public Date urlExpiryDate;
    }

    @AuraEnabled(cacheable=true)
    public static List<BookingLink> getBookingLinks() {
        List<BookingLink> links = new List<BookingLink>();

        for (AppointmentInvitation invitation : [
            SELECT Id, InvitationIdentifier, InvitationUrl, AppointmentType,
                   BookingStartDate, BookingEndDate, UrlExpiryDate,
                   ServiceTerritory.Name,
                   (SELECT ParticipantServiceResource.Name
                    FROM AppointmentInvitations
                    WHERE IsRequiredResource = true
                    LIMIT 1)
            FROM AppointmentInvitation
            WHERE IsActive = true
              AND InvitationUrl != null
              AND (BookingEndDate = null OR BookingEndDate >= TODAY)
              AND (UrlExpiryDate = null OR UrlExpiryDate >= TODAY)
            WITH USER_MODE
            ORDER BY ServiceTerritory.Name ASC NULLS LAST
        ]) {
            BookingLink link = new BookingLink();
            link.invitationId = invitation.Id;
            link.invitationKey = invitation.InvitationIdentifier;
            link.invitationUrl = invitation.InvitationUrl;
            link.appointmentType = invitation.AppointmentType;
            link.bookingStartDate = invitation.BookingStartDate;
            link.bookingEndDate = invitation.BookingEndDate;
            link.urlExpiryDate = invitation.UrlExpiryDate;
            link.serviceTerritoryName = invitation.ServiceTerritory != null ? invitation.ServiceTerritory.Name : null;

            List<AppointmentInvitee> invitees = invitation.AppointmentInvitations;
            if (!invitees.isEmpty() && invitees[0].ParticipantServiceResource != null) {
                link.recruiterName = invitees[0].ParticipantServiceResource.Name;
            }

            links.add(link);
        }

        return links;
    }
}